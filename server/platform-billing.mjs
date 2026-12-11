import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { isSingleEmail } from './email-address.mjs';
import { RequestError } from './orders.mjs';

const DAY = 86_400_000;
const MAX_AMOUNT = 100_000_000_000;
const CURRENCY = 'RUB';
const PDF_LIMIT = 600 * 1024;
const SELLER_FIELDS = ['legalName', 'inn', 'kpp', 'ogrn', 'address', 'bankName', 'bik', 'account', 'correspondentAccount', 'email'];
const DATE_FORMAT = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' });
const FINANCE_ROLES = ['owner', 'finance'];
const REMINDER_KINDS = new Set(['invoice_due_7', 'invoice_due_1', 'invoice_overdue']);
const MISSING_BILLING_EMAIL = 'В карточке компании нет email для оплаты.';

function reject(message, status = 400) {
  throw new RequestError(status, message);
}

function field(data, key, { required = false, max = 500 } = {}) {
  const raw = data[key];
  if (raw != null && typeof raw !== 'string') reject(`Поле «${key}» должно быть строкой.`);
  const value = raw?.trim() ?? '';
  if ((required && !value) || value.length > max || value.includes('\0')) reject(`Проверьте поле «${key}».`);
  return value;
}

function integer(value, min, max, name) {
  if (!Number.isSafeInteger(value) || value < min || value > max) reject(`Проверьте поле «${name}».`);
  return value;
}

function day(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) reject(`Укажите «${label}» в формате ГГГГ-ММ-ДД.`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || value < '2000-01-01') reject(`Проверьте дату «${label}».`);
  return value;
}

function addDays(value, days) {
  return new Date(Date.parse(`${value}T00:00:00.000Z`) + days * DAY).toISOString().slice(0, 10);
}

function addMonths(value, months, anchor) {
  const [year, month] = value.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(anchor, last))).toISOString().slice(0, 10);
}

function dayDifference(from, to) {
  return (Date.parse(to) - Date.parse(from)) / DAY;
}

function dayOfMonth(value) {
  return Number(value.slice(8, 10));
}

function dateTime(value) {
  const input = typeof value === 'string' ? value.trim() : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) return new Date(`${day(input, 'дата платежа')}T00:00:00+03:00`).toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(input)) reject('Укажите дату операции ISO 8601 с часовым поясом.');
  day(input.slice(0, 10), 'дата платежа');
  const timestamp = new Date(input);
  if (Number.isNaN(timestamp.getTime())) reject('Проверьте дату платежа.');
  return timestamp.toISOString();
}

function amountInKopecks(value) {
  const normalized = value.trim().replace(/[\s\u00a0]/g, '').replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) reject('Укажите положительную сумму в рублях с точностью до копеек.');
  const [units, cents = ''] = normalized.split('.');
  return integer(Number(units) * 100 + Number(cents.padEnd(2, '0')), 1, MAX_AMOUNT, 'сумма');
}

function statementReference(description) {
  const references = [...new Set(description.toUpperCase().match(/\bCW-[0-9A-F]{16}\b/g) ?? [])];
  return references.length === 1 ? references[0] : null;
}

function parseCSV(csv) {
  if (typeof csv !== 'string' || !csv.trim() || csv.length > 1_000_000) reject('Передайте CSV в UTF-8 размером до 1 МБ.');
  const source = csv.replace(/^\uFEFF/, '');
  const delimiter = source.split(/\r?\n/, 1)[0].includes(';') ? ';' : ',';
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  let quotedEnded = false;
  for (let index = 0; index <= source.length; index += 1) {
    const char = index === source.length ? '\n' : source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        quotedEnded = true;
      } else {
        value += char;
      }
      continue;
    }
    if (char === delimiter || char === '\r' || char === '\n') {
      row.push(value.trim());
      value = '';
      quotedEnded = false;
      if (char !== delimiter) {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (char === '\r' && source[index + 1] === '\n') index += 1;
        if (rows.length > 2001) reject('В одной загрузке допускается до 2000 операций.');
      }
    } else if (char === '"' && !value && !quotedEnded) {
      quoted = true;
    } else {
      if (char === '"' || quotedEnded) reject('Проверьте кавычки в CSV.');
      value += char;
    }
  }
  if (quoted) reject('Закройте кавычки в CSV.');
  const [header, ...data] = rows;
  const required = ['externalId', 'occurredAt', 'amount', 'currency', 'payerInn', 'description'];
  if (!header || new Set(header).size !== header.length || required.some((name) => !header.includes(name))) {
    reject(`Заголовок CSV должен содержать поля ${required.join(', ')}.`);
  }
  if (!data.length) reject('В CSV нет операций.');
  return data.map((values, index) => {
    if (values.length !== header.length) reject(`Проверьте число колонок в строке данных ${index + 1}.`);
    return Object.fromEntries(header.map((name, column) => [name, values[column]]));
  });
}

function setup(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS billing_revisions (
      tenant_id TEXT PRIMARY KEY,
      version INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_settings (
      key TEXT PRIMARY KEY,
      body TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_plans (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      version INTEGER NOT NULL,
      name TEXT NOT NULL,
      amount_kopecks INTEGER NOT NULL CHECK (amount_kopecks > 0),
      interval_months INTEGER NOT NULL,
      grace_days INTEGER NOT NULL,
      active INTEGER NOT NULL,
      included_locations INTEGER,
      included_users INTEGER,
      description TEXT NOT NULL,
      vat_label TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (code, version)
    );
    CREATE TABLE IF NOT EXISTS billing_subscriptions (
      tenant_id TEXT PRIMARY KEY,
      plan_id TEXT REFERENCES billing_plans(id),
      started_on TEXT NOT NULL,
      anchor_day INTEGER NOT NULL,
      trial_until TEXT,
      manual_from TEXT,
      manual_until TEXT,
      cancel_at TEXT,
      last_status TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_invoices (
      id TEXT PRIMARY KEY,
      reference TEXT NOT NULL UNIQUE,
      tenant_id TEXT NOT NULL REFERENCES billing_subscriptions(tenant_id),
      plan_id TEXT NOT NULL REFERENCES billing_plans(id),
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      due_date TEXT NOT NULL,
      amount_kopecks INTEGER NOT NULL CHECK (amount_kopecks > 0),
      description TEXT NOT NULL,
      vat_label TEXT NOT NULL,
      seller TEXT NOT NULL,
      buyer TEXT NOT NULL,
      issued_at TEXT NOT NULL,
      void_at TEXT,
      void_reason TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS billing_invoice_period ON billing_invoices (tenant_id, period_start) WHERE void_at IS NULL;
    CREATE INDEX IF NOT EXISTS billing_invoices_tenant ON billing_invoices (tenant_id, period_start);
    CREATE TABLE IF NOT EXISTS billing_payments (
      id TEXT PRIMARY KEY,
      external_id TEXT NOT NULL UNIQUE,
      occurred_at TEXT NOT NULL,
      amount_kopecks INTEGER NOT NULL CHECK (amount_kopecks > 0),
      payer_inn TEXT NOT NULL,
      description TEXT NOT NULL,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_allocations (
      id TEXT PRIMARY KEY,
      request_key TEXT NOT NULL UNIQUE,
      payment_id TEXT NOT NULL REFERENCES billing_payments(id),
      invoice_id TEXT NOT NULL REFERENCES billing_invoices(id),
      amount_kopecks INTEGER NOT NULL CHECK (amount_kopecks > 0),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS billing_allocations_payment ON billing_allocations (payment_id);
    CREATE INDEX IF NOT EXISTS billing_allocations_invoice ON billing_allocations (invoice_id);
    CREATE TABLE IF NOT EXISTS billing_refunds (
      id TEXT PRIMARY KEY,
      external_id TEXT NOT NULL UNIQUE,
      payment_id TEXT NOT NULL REFERENCES billing_payments(id),
      invoice_id TEXT REFERENCES billing_invoices(id),
      amount_kopecks INTEGER NOT NULL CHECK (amount_kopecks > 0),
      occurred_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS billing_refunds_payment ON billing_refunds (payment_id);
    CREATE INDEX IF NOT EXISTS billing_refunds_invoice ON billing_refunds (invoice_id);
    CREATE TABLE IF NOT EXISTS billing_notifications (
      id TEXT PRIMARY KEY,
      dedup_key TEXT NOT NULL UNIQUE,
      tenant_id TEXT NOT NULL,
      invoice_id TEXT,
      kind TEXT NOT NULL,
      recipient TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS billing_notifications_pending ON billing_notifications (status, next_attempt_at);
    CREATE TABLE IF NOT EXISTS billing_documents (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      invoice_id TEXT REFERENCES billing_invoices(id),
      kind TEXT NOT NULL CHECK (kind IN ('act', 'upd', 'invoice', 'other')),
      number TEXT NOT NULL,
      document_date TEXT NOT NULL,
      file_name TEXT NOT NULL,
      digest TEXT NOT NULL,
      content BLOB NOT NULL,
      size INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      revoked_at TEXT,
      revoked_reason TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS billing_documents_active ON billing_documents (tenant_id, kind, number, document_date) WHERE revoked_at IS NULL;
    CREATE INDEX IF NOT EXISTS billing_documents_tenant ON billing_documents (tenant_id, document_date);
    CREATE VIEW IF NOT EXISTS billing_invoice_balances AS
      SELECT invoice.*,
        COALESCE((SELECT sum(amount_kopecks) FROM billing_allocations WHERE invoice_id = invoice.id), 0)
        - COALESCE((SELECT sum(amount_kopecks) FROM billing_refunds WHERE invoice_id = invoice.id), 0) AS paid_kopecks
      FROM billing_invoices AS invoice;
    CREATE VIEW IF NOT EXISTS billing_payment_balances AS
      SELECT payment.*,
        COALESCE((SELECT sum(amount_kopecks) FROM billing_allocations WHERE payment_id = payment.id), 0) AS allocated_kopecks,
        COALESCE((SELECT sum(amount_kopecks) FROM billing_refunds WHERE payment_id = payment.id), 0) AS refunded_kopecks,
        COALESCE((SELECT sum(amount_kopecks) FROM billing_refunds WHERE payment_id = payment.id AND invoice_id IS NULL), 0) AS unallocated_refunds,
        (SELECT invoice.tenant_id FROM billing_allocations AS allocation JOIN billing_invoices AS invoice ON allocation.invoice_id = invoice.id
          WHERE allocation.payment_id = payment.id LIMIT 1) AS tenant_id
      FROM billing_payments AS payment;
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    const hasInAppVisibility = db.prepare('PRAGMA table_info(billing_notifications)').all().some(({ name }) => name === 'hidden_reason');
    if (!hasInAppVisibility) {
      db.exec('ALTER TABLE billing_notifications ADD COLUMN hidden_reason TEXT');
      db.prepare(`UPDATE billing_notifications SET hidden_reason = last_error
        WHERE status = 'skipped' AND last_error <> ?`).run(MISSING_BILLING_EMAIL);
      db.exec(`
        UPDATE billing_notifications AS n SET hidden_reason = 'Счёт закрыт.'
        WHERE n.hidden_reason IS NULL AND n.kind IN ('invoice_due_7', 'invoice_due_1', 'invoice_overdue')
          AND EXISTS (SELECT 1 FROM billing_invoice_balances i WHERE i.id = n.invoice_id
            AND (i.void_at IS NOT NULL OR i.paid_kopecks >= i.amount_kopecks));
        UPDATE billing_notifications AS n SET hidden_reason = 'Счёт аннулирован.'
        WHERE n.hidden_reason IS NULL AND n.kind = 'invoice_issued'
          AND EXISTS (SELECT 1 FROM billing_invoices i WHERE i.id = n.invoice_id AND i.void_at IS NOT NULL);
        UPDATE billing_notifications AS n SET hidden_reason = 'Документ отозван.'
        WHERE n.hidden_reason IS NULL AND n.kind = 'document_ready'
          AND EXISTS (SELECT 1 FROM billing_documents d WHERE d.id = substr(n.dedup_key, length('document_ready:') + 1)
            AND d.revoked_at IS NOT NULL);
        UPDATE billing_notifications AS n SET hidden_reason = 'Доступно более новое напоминание.'
        WHERE n.hidden_reason IS NULL AND n.kind IN ('invoice_due_7', 'invoice_due_1')
          AND EXISTS (SELECT 1 FROM billing_notifications newer WHERE
            newer.dedup_key = 'invoice_overdue:' || n.invoice_id
            OR (n.kind = 'invoice_due_7' AND newer.dedup_key = 'invoice_due_1:' || n.invoice_id));
      `);
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS billing_in_app_notices ON billing_notifications (tenant_id, created_at DESC, id) WHERE hidden_reason IS NULL;
      CREATE VIEW IF NOT EXISTS billing_visible_notices AS
        SELECT id, tenant_id, subject, message, created_at FROM billing_notifications WHERE hidden_reason IS NULL;
      COMMIT;
    `);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function createBilling(db, { identity, deliver, origin, clock = () => new Date(), seller: configuredSeller = {} } = {}) {
  setup(db);
  const publicURL = origin ? new URL(origin) : null;
  const statements = new Map();
  const now = () => new Date(clock());
  const today = () => DATE_FORMAT.format(now());
  const stamp = () => now().toISOString();
  let ticking = false;

  function query(sql) {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
    return statements.get(sql);
  }

  function get(sql, ...params) { return query(sql).get(...params); }
  function all(sql, ...params) { return query(sql).all(...params); }
  function run(sql, ...params) { return query(sql).run(...params); }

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

  function organization(id) {
    return identity.organizationById(id) ?? reject('Компания не найдена.', 404);
  }

  function bumpRevision(tenantId) {
    run(`INSERT INTO billing_revisions (tenant_id, version) VALUES (?, 1)
      ON CONFLICT(tenant_id) DO UPDATE SET version = version + 1`, tenantId);
  }

  function audit(actor, tenantId, action, details) {
    identity.audit(actor?.id ?? null, tenantId ?? null, `billing.${action}`, details);
    if (tenantId && action !== 'notification.requeued') bumpRevision(tenantId);
  }

  function revision(tenantId) {
    return get('SELECT version FROM billing_revisions WHERE tenant_id = ?', tenantId)?.version ?? 0;
  }

  function sellerProfile() {
    const row = get("SELECT body FROM billing_settings WHERE key = 'seller'");
    const profile = row ? JSON.parse(row.body) : configuredSeller ?? {};
    return Object.fromEntries(SELLER_FIELDS.map((key) => [key, typeof profile[key] === 'string' ? profile[key].trim() : '']));
  }

  function sellerReady(profile) {
    return Boolean(profile.legalName && /^\d{10}(?:\d{2})?$/.test(profile.inn) && profile.bankName && /^\d{9}$/.test(profile.bik) && /^\d{20}$/.test(profile.account));
  }

  function saveSeller(data, actor) {
    const profile = Object.fromEntries(SELLER_FIELDS.map((key) => [key, field(data.seller ?? {}, key, { max: 250 })]));
    if (!sellerReady(profile)) reject('Для выставления счетов укажите наименование продавца, ИНН, банк, БИК и расчётный счёт.');
    if (data.seller?.email === null || (profile.email && !isSingleEmail(profile.email))) reject('Введите корректный адрес электронной почты продавца.');
    for (const [key, pattern] of [['kpp', /^\d{9}$/], ['ogrn', /^\d{13}(?:\d{2})?$/], ['correspondentAccount', /^\d{20}$/]]) {
      if (profile[key] && !pattern.test(profile[key])) reject(`Проверьте поле «${key}».`);
    }
    return transact(() => {
      run("INSERT INTO billing_settings VALUES ('seller', ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body", JSON.stringify(profile));
      audit(actor, null, 'seller.updated', { inn: profile.inn });
      return { seller: profile, deliveryConfigured: Boolean(deliver) };
    });
  }

  function planDTO(row, latestVersion = row.version) {
    return {
      id: row.id, code: row.code, version: row.version, name: row.name, amountKopecks: row.amount_kopecks,
      intervalMonths: row.interval_months, graceDays: row.grace_days, active: Boolean(row.active),
      assignable: Boolean(row.active) && row.version === latestVersion,
      includedLocations: row.included_locations, includedUsers: row.included_users,
      description: row.description, vatLabel: row.vat_label, currency: CURRENCY, createdAt: row.created_at,
    };
  }

  function savePlan(data, actor) {
    const code = field(data, 'code', { required: true, max: 40 }).toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(code)) reject('Код тарифа должен состоять из латинских букв, цифр, дефисов или подчёркиваний.');
    const interval = data.intervalMonths ?? 1;
    if (![1, 3, 6, 12].includes(interval)) reject('Период тарифа должен быть 1, 3, 6 или 12 месяцев.');
    if (data.active != null && typeof data.active !== 'boolean') reject('Проверьте активность тарифа.');
    const name = field(data, 'name', { required: true, max: 120 });
    const amount = integer(data.amountKopecks, 1, MAX_AMOUNT, 'сумма в копейках');
    const grace = integer(data.graceDays ?? 7, 0, 90, 'льготные дни');
    const locations = data.includedLocations == null ? null : integer(data.includedLocations, 1, 10_000, 'филиалы');
    const users = data.includedUsers == null ? null : integer(data.includedUsers, 1, 100_000, 'пользователи');
    const description = field(data, 'description');
    const vatLabel = field(data, 'vatLabel', { max: 80 });
    return transact(() => {
      const id = randomUUID();
      const { version } = get('SELECT COALESCE(max(version), 0) + 1 AS version FROM billing_plans WHERE code = ?', code);
      run('INSERT INTO billing_plans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, code, version, name, amount, interval, grace, Number(data.active !== false), locations, users, description, vatLabel, stamp());
      audit(actor, null, 'plan.version_created', { id, code, version, amountKopecks: amount });
      return { plan: planDTO(get('SELECT * FROM billing_plans WHERE id = ?', id)) };
    });
  }

  function currentPlan(id) {
    const plan = get(`SELECT * FROM billing_plans AS plan WHERE id = ? AND active = 1
      AND version = (SELECT max(version) FROM billing_plans WHERE code = plan.code)`, id);
    return plan ?? reject('Выберите действующую версию тарифа.', 404);
  }

  function invoiceRows(tenantId) {
    return all('SELECT * FROM billing_invoice_balances WHERE tenant_id = ? ORDER BY period_start, issued_at', tenantId);
  }

  function subscriptionDates(row, invoices, on) {
    const paid = invoices.filter((invoice) => !invoice.void_at && invoice.paid_kopecks >= invoice.amount_kopecks);
    const periods = paid.map((invoice) => ({ start: invoice.period_start, end: invoice.period_end, kind: 'active' }));
    if (row.trial_until) periods.push({ start: row.started_on, end: row.trial_until, kind: 'trial' });
    if (row.manual_until) periods.push({ start: row.manual_from, end: row.manual_until, kind: 'active' });
    periods.sort((left, right) => left.start.localeCompare(right.start));
    const current = periods.filter((period) => period.start <= on && period.end > on);
    const previousEnd = periods.filter((period) => period.start <= on).map((period) => period.end).sort().at(-1);
    let accessUntil = previousEnd ?? row.started_on;
    for (const period of periods) {
      if (current.length && period.start <= accessUntil && period.end > accessUntil) accessUntil = period.end;
    }
    const paidThrough = paid.filter((invoice) => invoice.period_start <= accessUntil).at(-1)?.period_end ?? null;
    if (row.cancel_at && row.cancel_at < accessUntil) accessUntil = row.cancel_at;
    return { current, paidThrough, accessUntil };
  }

  function subscriptionDTO(row, on = today(), invoices = invoiceRows(row.tenant_id)) {
    const plan = row.plan_id ? get('SELECT * FROM billing_plans WHERE id = ?', row.plan_id) : null;
    const { current, paidThrough, accessUntil } = subscriptionDates(row, invoices, on);
    const graceEnd = plan && accessUntil > row.started_on ? addDays(accessUntil, plan.grace_days) : accessUntil;
    const graceUntil = row.cancel_at && row.cancel_at < graceEnd ? row.cancel_at : graceEnd;
    let status = 'restricted';
    if (row.cancel_at && row.cancel_at <= on) status = 'ended';
    else if (current.some((period) => period.kind === 'active')) status = 'active';
    else if (current.length) status = 'trial';
    else if (accessUntil > row.started_on && on < graceUntil) status = 'grace';
    return {
      tenantId: row.tenant_id, tenantName: identity.organizationById(row.tenant_id)?.name ?? '',
      planId: row.plan_id, planName: plan?.name ?? '', trialUntil: row.trial_until,
      paidThrough, accessUntil, graceUntil, cancelAt: row.cancel_at, status,
      branchLimit: plan?.included_locations ?? null, seatLimit: plan?.included_users ?? null,
      canRead: status !== 'ended', canWrite: ['active', 'trial', 'grace'].includes(status),
    };
  }

  function subscriptionRow(tenantId) {
    return get('SELECT * FROM billing_subscriptions WHERE tenant_id = ?', tenantId);
  }

  function subscriptionOrFail(tenantId) {
    return subscriptionRow(tenantId) ?? reject('Сначала назначьте компании тариф.', 409);
  }

  function access(tenantId) {
    const row = subscriptionRow(tenantId);
    return row ? subscriptionDTO(row) : { status: 'unconfigured', canRead: false, canWrite: false, branchLimit: null, seatLimit: null };
  }

  function configureSubscription(data, actor) {
    const tenantId = field(data, 'tenantId', { required: true, max: 120 });
    const planId = field(data, 'planId', { required: true, max: 120 });
    const trialDays = integer(data.trialDays ?? 0, 0, 365, 'пробный период');
    const on = today();
    const timestamp = stamp();
    return transact(() => {
      organization(tenantId);
      currentPlan(planId);
      const existing = subscriptionRow(tenantId);
      if (existing && trialDays) reject('Пробный период задаётся при первом назначении тарифа. Для действующей компании используйте продление.', 409);
      const trialUntil = trialDays ? addDays(on, trialDays) : null;
      run(`INSERT INTO billing_subscriptions (tenant_id, plan_id, started_on, anchor_day, trial_until, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET plan_id = excluded.plan_id, updated_at = excluded.updated_at`,
      tenantId, planId, on, dayOfMonth(trialUntil ?? on), trialUntil, timestamp, timestamp);
      audit(actor, tenantId, existing ? 'subscription.plan_changed' : 'subscription.created', { planId, previousPlanId: existing?.plan_id ?? null, trialDays });
      const subscription = subscriptionDTO(subscriptionOrFail(tenantId), on);
      return { subscription };
    });
  }

  function changeSubscription(tenantId, action, data, actor) {
    const reason = field(data, 'reason', { required: true });
    const on = today();
    return transact(() => {
      const row = subscriptionOrFail(tenantId);
      const before = subscriptionDTO(row, on);
      if (action === 'cancel') {
        if (data.immediate != null && typeof data.immediate !== 'boolean') reject('Укажите способ отмены подписки.');
        const cancelAt = data.immediate ? on : [before.accessUntil, on].sort().at(-1);
        if (row.cancel_at && row.cancel_at <= cancelAt) return { subscription: before };
        run('UPDATE billing_subscriptions SET cancel_at = ?, updated_at = ? WHERE tenant_id = ?', cancelAt, stamp(), tenantId);
        for (const invoice of invoiceRows(tenantId)) {
          if (!invoice.void_at && !invoice.paid_kopecks && invoice.period_start >= cancelAt) voidInvoice(invoice.id, { reason }, actor, true);
        }
        queue(tenantId, 'subscription_cancelled', `${tenantId}:${cancelAt}:${stamp()}`, 'Подписка отменена', `Рабочий доступ действует до ${cancelAt}.`);
      } else if (action === 'resume') {
        if (!row.cancel_at) return { subscription: before };
        run('UPDATE billing_subscriptions SET cancel_at = NULL, updated_at = ? WHERE tenant_id = ?', stamp(), tenantId);
      } else {
        const until = day(data.until, 'дата окончания продления');
        if (until <= on || until <= before.accessUntil || until > addDays(on, 3660)) reject('Укажите более позднюю дату окончания доступа в пределах 10 лет.');
        if (row.cancel_at) reject('Сначала возобновите отменённую подписку.', 409);
        const from = row.manual_until > on ? row.manual_from : [before.accessUntil, on].sort().at(-1);
        run('UPDATE billing_subscriptions SET manual_from = ?, manual_until = ?, updated_at = ? WHERE tenant_id = ?', from, until, stamp(), tenantId);
        queue(tenantId, 'subscription_extended', `${tenantId}:${until}`, 'Доступ к сервису продлён', `Доступ к сервису продлён до ${until}.`);
      }
      const subscription = subscriptionDTO(subscriptionOrFail(tenantId), on);
      audit(actor, tenantId, `subscription.${action}`, { reason, before: before.status, after: subscription.status, cancelAt: subscription.cancelAt, accessUntil: subscription.accessUntil });
      return { subscription };
    });
  }

  function invoiceDTO(row) {
    const buyer = JSON.parse(row.buyer);
    const balance = row.void_at ? 0 : row.amount_kopecks - row.paid_kopecks;
    const status = row.void_at ? 'void' : balance === 0 ? 'paid' : row.paid_kopecks ? 'partial' : 'open';
    return {
      id: row.id, reference: row.reference, tenantId: row.tenant_id, tenantName: buyer.name, planId: row.plan_id,
      periodStart: row.period_start, periodEnd: row.period_end, dueDate: row.due_date, issuedAt: row.issued_at,
      amountKopecks: row.amount_kopecks, paidKopecks: row.paid_kopecks, balanceKopecks: balance, currency: CURRENCY,
      status, overdue: balance > 0 && row.due_date < today(), periodEnded: row.period_end <= today(), seller: JSON.parse(row.seller), buyer,
      description: row.description, vatLabel: row.vat_label, voidAt: row.void_at, voidReason: row.void_reason,
      paymentPurpose: `Оплата по счёту ${row.reference} за доступ к сервису. ${row.vat_label}`.trim(),
    };
  }

  function invoiceRow(id) {
    return get('SELECT * FROM billing_invoice_balances WHERE id = ?', id) ?? reject('Счёт не найден.', 404);
  }

  function buyerProfile(org) {
    return {
      name: org.name, legalName: org.legalName || org.name, inn: org.inn ?? '', kpp: org.kpp ?? '',
      ogrn: org.ogrn ?? '', address: org.legalAddress ?? org.address ?? '',
    };
  }

  function renderAmount(kopecks) {
    return new Intl.NumberFormat('ru-RU', { style: 'currency', currency: CURRENCY }).format(kopecks / 100);
  }

  function issueInvoice(tenantId, actor, automatically = false) {
    const row = subscriptionOrFail(tenantId);
    const on = today();
    if (!row.plan_id || row.cancel_at) {
      if (automatically) return null;
      return reject('Выставить счёт можно только для подписки с действующим назначением тарифа без запланированной отмены.', 409);
    }
    const plan = get('SELECT * FROM billing_plans WHERE id = ?', row.plan_id);
    const invoices = invoiceRows(tenantId);
    const open = invoices.find((invoice) => !invoice.void_at && invoice.period_end > on && invoice.paid_kopecks < invoice.amount_kopecks);
    if (open) return invoiceDTO(open);
    const lastInvoice = invoices.filter((invoice) => !invoice.void_at).at(-1);
    if (automatically && lastInvoice && lastInvoice.paid_kopecks < lastInvoice.amount_kopecks) return null;
    const lastEnd = lastInvoice?.period_end;
    const dates = [on, lastEnd, row.trial_until, row.manual_until].filter(Boolean).sort();
    const start = dates.at(-1);
    if (automatically && dayDifference(on, start) > 7) return null;
    const seller = sellerProfile();
    const buyer = buyerProfile(organization(tenantId));
    if (!sellerReady(seller) || !/^\d{10}(?:\d{2})?$/.test(buyer.inn) || !plan.vat_label) {
      if (automatically) return null;
      return reject('Перед выставлением счёта заполните реквизиты продавца и ИНН плательщика, а в тарифе укажите условие по НДС.', 409);
    }
    const anchor = start === lastEnd || start === row.trial_until ? row.anchor_day : dayOfMonth(start);
    const end = addMonths(start, plan.interval_months, anchor);
    const due = start > on ? start : addDays(on, 7);
    const description = `Доступ к сервису по тарифу «${plan.name}» за период ${start} — ${end}.`;
    const id = randomUUID();
    const reference = `CW-${randomBytes(8).toString('hex').toUpperCase()}`;
    const existing = get('SELECT * FROM billing_invoice_balances WHERE tenant_id = ? AND period_start = ? AND void_at IS NULL', tenantId, start);
    if (existing) return invoiceDTO(existing);
    if (anchor !== row.anchor_day) run('UPDATE billing_subscriptions SET anchor_day = ? WHERE tenant_id = ?', anchor, tenantId);
    run(`INSERT INTO billing_invoices (id, reference, tenant_id, plan_id, period_start, period_end, due_date,
      amount_kopecks, description, vat_label, seller, buyer, issued_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, reference, tenantId, plan.id, start, end, due, plan.amount_kopecks, description, plan.vat_label,
    JSON.stringify(seller), JSON.stringify(buyer), stamp());
    const invoice = invoiceDTO(invoiceRow(id));
    queue(tenantId, 'invoice_issued', id, `Счёт ${reference} готов`, `Сумма ${renderAmount(invoice.amountKopecks)}. Срок оплаты ${due}. Реквизиты доступны в разделе «Подписка» сервиса.`, id);
    audit(actor, tenantId, 'invoice.issued', { id, reference, periodStart: start, periodEnd: end, amountKopecks: plan.amount_kopecks });
    return invoice;
  }

  function voidInvoice(id, data, actor, nested = false) {
    const reason = field(data, 'reason', { required: true });
    const operation = () => {
      const row = invoiceRow(id);
      if (row.void_at) return { invoice: invoiceDTO(row) };
      if (row.paid_kopecks) reject('У счёта есть зачисленная оплата. Сначала отразите подтверждённый возврат.', 409);
      run('UPDATE billing_invoices SET void_at = ?, void_reason = ? WHERE id = ?', stamp(), reason, id);
      hideNotices('Счёт аннулирован.', { invoiceId: id, kinds: ['invoice_issued', ...REMINDER_KINDS] });
      audit(actor, row.tenant_id, 'invoice.voided', { id, reference: row.reference, reason });
      return { invoice: invoiceDTO(invoiceRow(id)) };
    };
    return nested ? operation() : transact(operation);
  }

  function paymentRow(id) {
    return get('SELECT * FROM billing_payment_balances WHERE id = ?', id) ?? reject('Банковская операция не найдена.', 404);
  }

  function availableBalance(payment) {
    return payment.amount_kopecks - payment.allocated_kopecks - payment.unallocated_refunds;
  }

  function paymentDTO(row) {
    const availableKopecks = availableBalance(row);
    const allocations = all(`SELECT id, invoice_id AS invoiceId, amount_kopecks AS amountKopecks, created_at AS createdAt
      FROM billing_allocations WHERE payment_id = ? ORDER BY created_at, id`, row.id);
    let status = 'allocated';
    if (row.refunded_kopecks === row.amount_kopecks) status = 'refunded';
    else if (!row.tenant_id) status = 'unmatched';
    else if (availableKopecks) status = 'credit';
    return {
      id: row.id, tenantId: row.tenant_id, externalId: row.external_id, occurredAt: row.occurred_at, currency: CURRENCY,
      amountKopecks: row.amount_kopecks, allocatedKopecks: row.allocated_kopecks, refundedKopecks: row.refunded_kopecks,
      availableKopecks, description: row.description, payerInn: row.payer_inn, allocations, status,
      source: row.source, createdAt: row.created_at,
    };
  }

  function bankPaymentInput(data, source) {
    const externalId = field(data, 'externalId', { required: true, max: 200 });
    const occurredAt = dateTime(data.occurredAt);
    const amount = source === 'csv' ? amountInKopecks(data.amount) : integer(data.amountKopecks, 1, MAX_AMOUNT, 'сумма в копейках');
    const currency = field(data, 'currency', { max: 3 }) || CURRENCY;
    const payerInn = field(data, 'payerInn', { max: 12 });
    if (currency !== CURRENCY) reject('Поддерживаются только банковские операции в рублях.');
    if (payerInn && !/^\d{10}(?:\d{2})?$/.test(payerInn)) reject('ИНН плательщика должен содержать 10 или 12 цифр.');
    if (new Date(occurredAt) > now()) reject('Дата подтверждённой банковской операции ещё не наступила.');
    return { externalId, occurredAt, amount, payerInn, description: field(data, 'description', { max: 2000 }), source };
  }

  function insertPayment(data) {
    if (get('SELECT 1 FROM billing_refunds WHERE external_id = ?', data.externalId)) reject('Этот внешний идентификатор уже принадлежит возврату.', 409);
    const existing = get('SELECT * FROM billing_payments WHERE external_id = ?', data.externalId);
    if (existing) {
      if (existing.amount_kopecks !== data.amount || DATE_FORMAT.format(new Date(existing.occurred_at)) !== DATE_FORMAT.format(new Date(data.occurredAt))
        || (existing.payer_inn && data.payerInn && existing.payer_inn !== data.payerInn)) {
        reject(`Операция «${data.externalId}» уже существует с другой суммой, датой или ИНН.`, 409);
      }
      return { id: existing.id, duplicate: true };
    }
    const id = randomUUID();
    run('INSERT INTO billing_payments VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id, data.externalId, data.occurredAt, data.amount, data.payerInn, data.description, data.source, stamp());
    return { id, duplicate: false };
  }

  function putAllocation(paymentId, invoiceId, amountKopecks, reason, operationId, actor) {
    const payment = paymentRow(paymentId);
    const invoice = invoiceRow(invoiceId);
    const requestKey = JSON.stringify([paymentId, invoiceId, operationId ?? amountKopecks ?? 'remainder']);
    const previous = get('SELECT * FROM billing_allocations WHERE request_key = ?', requestKey);
    if (previous) {
      if (amountKopecks != null && amountKopecks !== previous.amount_kopecks) reject('У операции подтверждения уже зафиксирована другая сумма.', 409);
      return { id: previous.id, duplicate: true };
    }
    if (payment.tenant_id && payment.tenant_id !== invoice.tenant_id) reject('Средства уже зачислены другой компании.', 409);
    if (invoice.void_at) reject('Счёт аннулирован.', 409);
    const maximum = Math.min(availableBalance(payment), invoice.amount_kopecks - invoice.paid_kopecks);
    const amount = amountKopecks ?? maximum;
    if (amount <= 0 || amount > maximum) reject('Сумма превышает доступный остаток платежа или счёта.', 409);
    const id = randomUUID();
    run('INSERT INTO billing_allocations VALUES (?, ?, ?, ?, ?, ?)', id, requestKey, paymentId, invoiceId, amount, stamp());
    const completed = amount + invoice.paid_kopecks === invoice.amount_kopecks;
    if (completed) hideNotices('Счёт закрыт.', { invoiceId, kinds: [...REMINDER_KINDS] });
    queue(invoice.tenant_id, completed ? 'invoice_paid' : 'payment_partially_allocated', id,
      completed ? `Счёт ${invoice.reference} оплачен` : `Частичная оплата счёта ${invoice.reference}`,
      `По счёту ${invoice.reference} зачислено ${renderAmount(amount)}.${completed ? ' Оплата подтверждена.' : ` Остаток ${renderAmount(invoice.amount_kopecks - invoice.paid_kopecks - amount)}.`}`,
      invoiceId);
    audit(actor, invoice.tenant_id, 'payment.allocated', { paymentId, invoiceId, id, amountKopecks: amount, reason });
    return { id, duplicate: false };
  }

  function manualPayment(data, actor) {
    const input = bankPaymentInput(data, 'manual');
    const reason = field(data, 'reason', { required: true });
    const invoiceId = field(data, 'invoiceId', { required: true, max: 120 });
    return transact(() => {
      const invoice = invoiceRow(invoiceId);
      const result = insertPayment(input);
      if (!result.duplicate) {
        audit(actor, invoice.tenant_id, 'payment.recorded', { paymentId: result.id, externalId: input.externalId, amountKopecks: input.amount, reason });
      }
      const alreadyAllocated = get('SELECT 1 FROM billing_allocations WHERE payment_id = ? AND invoice_id = ?', result.id, invoiceId);
      if (!alreadyAllocated) putAllocation(result.id, invoiceId, null, reason, 'confirmed-payment', actor);
      return { payment: paymentDTO(paymentRow(result.id)), invoice: invoiceDTO(invoiceRow(invoiceId)) };
    });
  }

  function allocatePayment(id, data, actor) {
    const invoiceId = field(data, 'invoiceId', { required: true, max: 120 });
    const reason = field(data, 'reason', { required: true });
    const operationId = field(data, 'operationId', { max: 120 }) || null;
    const amount = data.amountKopecks == null ? null : integer(data.amountKopecks, 1, MAX_AMOUNT, 'сумма в копейках');
    return transact(() => {
      putAllocation(id, invoiceId, amount, reason, operationId, actor);
      return { payment: paymentDTO(paymentRow(id)), invoice: invoiceDTO(invoiceRow(invoiceId)) };
    });
  }

  function statementInvoice(description) {
    const reference = statementReference(description);
    return reference ? get('SELECT * FROM billing_invoice_balances WHERE reference = ?', reference) : null;
  }

  function reconcileStatementPayment(payment, input, invoice, actor) {
    if (!invoice || invoice.void_at || !input.payerInn || input.payerInn !== JSON.parse(invoice.buyer).inn ||
        input.amount !== invoice.amount_kopecks - invoice.paid_kopecks) return false;
    putAllocation(payment.id, invoice.id, input.amount, 'Сверка назначения платежа, ИНН и остатка счёта по выписке.', 'bank-import', actor);
    return true;
  }

  function importBank(data, actor) {
    const inputs = parseCSV(data.csv).map((row) => bankPaymentInput(row, 'csv'));
    return transact(() => {
      const result = { imported: 0, matched: 0, unmatched: 0, duplicates: 0 };
      for (const input of inputs) {
        const payment = insertPayment(input);
        if (payment.duplicate) {
          result.duplicates += 1;
          continue;
        }
        result.imported += 1;
        const invoice = statementInvoice(input.description);
        if (reconcileStatementPayment(payment, input, invoice, actor)) {
          result.matched += 1;
        } else {
          result.unmatched += 1;
        }
      }
      audit(actor, null, 'payment.csv_imported', result);
      return result;
    });
  }

  function hasLegacyStatementOverlap(input, invoice) {
    const date = DATE_FORMAT.format(new Date(input.occurredAt));
    const from = dateTime(date);
    const until = dateTime(addDays(date, 1));
    const candidates = all(`
      SELECT p.description, p.payer_inn, EXISTS (
        SELECT 1 FROM billing_allocations a WHERE a.payment_id = p.id AND a.invoice_id = ?
      ) AS allocated_to_invoice
      FROM billing_payments p
      WHERE p.source IN ('manual', 'csv') AND p.amount_kopecks = ? AND p.occurred_at >= ? AND p.occurred_at < ?
        AND (? = '' OR p.payer_inn = '' OR p.payer_inn = ?)
    `, invoice.id, input.amount, from, until, input.payerInn, input.payerInn);
    return candidates.some((payment) => payment.allocated_to_invoice ||
      (input.payerInn && payment.payer_inn === input.payerInn && statementReference(payment.description) === invoice.reference));
  }

  function invoiceUsesCurrentSeller(invoice, seller) {
    if (!invoice || !seller) return false;
    let snapshot;
    try {
      snapshot = JSON.parse(invoice.seller);
    } catch {
      return false;
    }
    return snapshot?.account === seller.account && snapshot.inn === seller.inn &&
      typeof snapshot.legalName === 'string' && typeof snapshot.bankName === 'string' &&
      typeof snapshot.bik === 'string' && sellerReady(snapshot);
  }

  function importSberPayments(items) {
    if (!Array.isArray(items) || items.length > 2000) reject('Передайте не более 2000 операций Сбера.');
    const inputs = items.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) reject('Проверьте данные операции Сбера.');
      return bankPaymentInput({ ...item, externalId: item.id }, 'sber');
    });
    const result = { imported: 0, matched: 0, unmatched: 0, duplicates: 0, ignored: 0, conflicts: 0 };
    if (!inputs.length) return result;
    const firstById = new Map();
    const conflictingIds = new Set();
    for (const input of inputs) {
      const first = firstById.get(input.externalId);
      if (!first) firstById.set(input.externalId, input);
      else if (first.amount !== input.amount || first.occurredAt !== input.occurredAt || first.payerInn !== input.payerInn ||
          statementReference(first.description) !== statementReference(input.description)) conflictingIds.add(input.externalId);
    }
    return transact(() => {
      const currentSeller = sellerProfile();
      const activeSeller = sellerReady(currentSeller) && [currentSeller.inn, currentSeller.bik, currentSeller.account]
        .every((identifier) => /[1-9]/.test(identifier)) ? currentSeller : null;
      for (const input of inputs) {
        if (conflictingIds.has(input.externalId)) {
          result.conflicts += 1;
          continue;
        }
        const invoice = statementInvoice(input.description);
        if (!invoiceUsesCurrentSeller(invoice, activeSeller)) {
          result.ignored += 1;
          continue;
        }
        const exists = get('SELECT 1 FROM billing_payments WHERE external_id = ?', input.externalId);
        if (!exists && hasLegacyStatementOverlap(input, invoice)) {
          // A different bank ID may be an overpayment or a transfer already entered by hand.
          result.conflicts += 1;
          continue;
        }
        let payment;
        try {
          payment = insertPayment(input);
        } catch (error) {
          if (!(error instanceof RequestError) || error.status !== 409) throw error;
          result.conflicts += 1;
          continue;
        }
        if (payment.duplicate) {
          result.duplicates += 1;
          continue;
        }
        result.imported += 1;
        if (reconcileStatementPayment(payment, input, invoice, null)) result.matched += 1;
        else result.unmatched += 1;
      }
      if (result.imported) audit(null, null, 'payment.sber_imported', result);
      return result;
    });
  }

  function refundDTO(row) {
    return {
      id: row.id, paymentId: row.payment_id, invoiceId: row.invoice_id, amountKopecks: row.amount_kopecks,
      occurredAt: row.occurred_at, externalId: row.external_id, reason: row.reason, currency: CURRENCY,
    };
  }

  function recordRefund(paymentId, data, actor) {
    const externalId = field(data, 'externalId', { required: true, max: 200 });
    const invoiceId = field(data, 'invoiceId', { max: 120 }) || null;
    const reason = field(data, 'reason', { required: true });
    const amount = integer(data.amountKopecks, 1, MAX_AMOUNT, 'сумма возврата в копейках');
    const occurredAt = dateTime(data.occurredAt);
    return transact(() => {
      const payment = paymentRow(paymentId);
      if (get('SELECT 1 FROM billing_payments WHERE external_id = ?', externalId)) reject('Этот внешний идентификатор уже принадлежит платежу.', 409);
      const duplicate = get('SELECT * FROM billing_refunds WHERE external_id = ?', externalId);
      if (duplicate) {
        if (duplicate.payment_id !== paymentId || duplicate.invoice_id !== invoiceId || duplicate.amount_kopecks !== amount || duplicate.occurred_at !== occurredAt) {
          reject('Этот внешний идентификатор уже принадлежит другому возврату.', 409);
        }
        return { refund: refundDTO(duplicate), payment: paymentDTO(payment) };
      }
      if (occurredAt < payment.occurred_at || new Date(occurredAt) > now()) reject('Дата возврата должна быть между датой оплаты и текущей датой.');
      let available = availableBalance(payment);
      if (invoiceId) {
        const { remaining } = get(`SELECT
          COALESCE((SELECT sum(amount_kopecks) FROM billing_allocations WHERE payment_id = ? AND invoice_id = ?), 0)
          - COALESCE((SELECT sum(amount_kopecks) FROM billing_refunds WHERE payment_id = ? AND invoice_id = ?), 0) AS remaining`,
        paymentId, invoiceId, paymentId, invoiceId);
        available = remaining;
      }
      if (amount > available) reject('Сумма возврата превышает остаток указанного платежа.', 409);
      const id = randomUUID();
      run('INSERT INTO billing_refunds VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, externalId, paymentId, invoiceId, amount, occurredAt, reason, stamp());
      if (payment.tenant_id) queue(payment.tenant_id, 'payment_refunded', id, 'Возврат оплаты за сервис', `Подтверждён возврат ${renderAmount(amount)}.`, invoiceId);
      audit(actor, payment.tenant_id, 'payment.refunded', { id, paymentId, invoiceId, externalId, amountKopecks: amount, reason });
      return { refund: refundDTO(get('SELECT * FROM billing_refunds WHERE id = ?', id)), payment: paymentDTO(paymentRow(paymentId)) };
    });
  }

  function notificationDTO(row) {
    return {
      id: row.id, tenantId: row.tenant_id, invoiceId: row.invoice_id, recipient: row.recipient, kind: row.kind,
      subject: row.subject, status: row.status, attempts: row.attempts, nextAttemptAt: row.next_attempt_at,
      lastError: row.last_error, createdAt: row.created_at, sentAt: row.sent_at,
    };
  }

  function recipientFor(tenantId) {
    const org = identity.organizationById(tenantId);
    return [org?.billingEmail, org?.ownerEmail].find(isSingleEmail) ?? '';
  }

  function queue(tenantId, kind, eventKey, subject, message, invoiceId = null) {
    const recipient = recipientFor(tenantId);
    const status = recipient ? 'queued' : 'skipped';
    const lastError = recipient ? '' : MISSING_BILLING_EMAIL;
    const slug = publicURL && identity.organizationById(tenantId)?.slug;
    const text = slug ? `${message}\n\nCRM компании: ${new URL(`/t/${encodeURIComponent(slug)}`, publicURL).href}` : message;
    const inserted = run(`INSERT INTO billing_notifications (id, dedup_key, tenant_id, invoice_id, kind, recipient, subject,
      message, status, next_attempt_at, last_error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(dedup_key) DO NOTHING`,
    randomUUID(), `${kind}:${eventKey}`, tenantId, invoiceId, kind, recipient, subject, text, status, stamp(), lastError, stamp());
    if (inserted.changes) bumpRevision(tenantId);
  }

  function hideNotices(reason, { invoiceId = null, kinds = [], dedupKey = null }) {
    run(`UPDATE billing_notifications SET hidden_reason = ?,
        status = CASE WHEN status IN ('queued', 'failed', 'skipped') THEN 'skipped' ELSE status END,
        last_error = CASE WHEN status IN ('queued', 'failed', 'skipped') THEN ? ELSE last_error END
      WHERE hidden_reason IS NULL AND (dedup_key = ? OR
        (invoice_id = ? AND kind IN (SELECT value FROM json_each(?))))`,
    reason, reason, dedupKey, invoiceId, JSON.stringify(kinds));
  }

  function retryNotification(id, actor) {
    return transact(() => {
      const row = get('SELECT * FROM billing_notifications WHERE id = ?', id) ?? reject('Уведомление не найдено.', 404);
      if (row.hidden_reason !== null) reject('Это уведомление больше не актуально.', 409);
      if (row.status === 'sent' || row.status === 'sending') reject('Уведомление уже отправлено или отправляется.', 409);
      if (REMINDER_KINDS.has(row.kind)) {
        const invoice = invoiceRow(row.invoice_id);
        if (invoice.void_at || invoice.paid_kopecks >= invoice.amount_kopecks) reject('Счёт закрыт.', 409);
      }
      const recipient = recipientFor(row.tenant_id);
      if (!recipient) reject('Сначала укажите email для оплаты в карточке компании.', 409);
      run("UPDATE billing_notifications SET status = 'queued', recipient = ?, next_attempt_at = ?, last_error = '', attempts = 0 WHERE id = ?", recipient, stamp(), id);
      audit(actor, row.tenant_id, 'notification.requeued', { id });
      return { notification: notificationDTO(get('SELECT * FROM billing_notifications WHERE id = ?', id)) };
    });
  }

  function documentDTO(row) {
    return {
      id: row.id, tenantId: row.tenant_id, tenantName: identity.organizationById(row.tenant_id)?.name ?? '', invoiceId: row.invoice_id,
      kind: row.kind, number: row.number, documentDate: row.document_date, fileName: row.file_name, size: row.size,
      createdAt: row.created_at, revokedAt: row.revoked_at, revokedReason: row.revoked_reason,
    };
  }

  const documentColumns = `id, tenant_id, invoice_id, kind, number, document_date, file_name, digest, size,
    created_at, revoked_at, revoked_reason`;

  function documents(tenantId) {
    const rows = tenantId
      ? all(`SELECT ${documentColumns} FROM billing_documents WHERE tenant_id = ? AND revoked_at IS NULL ORDER BY document_date DESC, created_at DESC`, tenantId)
      : all(`SELECT ${documentColumns} FROM billing_documents ORDER BY document_date DESC, created_at DESC`);
    return rows.map(documentDTO);
  }

  function document(tenantId, id, { includeRevoked = false } = {}) {
    const row = get('SELECT * FROM billing_documents WHERE tenant_id = ? AND id = ? AND (? OR revoked_at IS NULL)', tenantId, id, Number(includeRevoked));
    if (!row) reject('Документ не найден.', 404);
    return { ...documentDTO(row), content: Buffer.from(row.content) };
  }

  function addDocument(data, actor) {
    const tenantId = field(data, 'tenantId', { required: true, max: 120 });
    const invoiceId = field(data, 'invoiceId', { max: 120 }) || null;
    const kind = field(data, 'kind', { required: true, max: 12 });
    const number = field(data, 'number', { required: true, max: 100 });
    const fileName = field(data, 'fileName', { required: true, max: 150 });
    const documentDate = day(data.documentDate, 'дата документа');
    if (!['act', 'upd', 'invoice', 'other'].includes(kind)) reject('Укажите тип документа.');
    if (/[<>:"/\\|?*\x00-\x1f\x7f]/.test(fileName) || !/\.pdf$/i.test(fileName)) reject('Укажите корректное имя PDF-файла.');
    const base64 = data.contentBase64;
    if (typeof base64 !== 'string' || base64.length > Math.ceil(PDF_LIMIT / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
      reject('Приложите PDF размером до 600 КБ.');
    }
    const content = Buffer.from(base64, 'base64');
    if (content.length > PDF_LIMIT || content.toString('base64') !== base64 || !/^%PDF-[12]\.\d/.test(content.subarray(0, 8).toString('ascii'))
      || !content.subarray(-1024).includes(Buffer.from('%%EOF'))) reject('Проверьте формат PDF.');
    const digest = createHash('sha256').update(content).digest('hex');
    return transact(() => {
      organization(tenantId);
      if (invoiceId && invoiceRow(invoiceId).tenant_id !== tenantId) reject('Счёт принадлежит другой компании.', 409);
      const existing = get(`SELECT ${documentColumns} FROM billing_documents WHERE tenant_id = ? AND kind = ?
        AND number = ? AND document_date = ? AND revoked_at IS NULL`, tenantId, kind, number, documentDate);
      if (existing) {
        if (existing.digest !== digest || existing.invoice_id !== invoiceId) reject('Документ с этим номером и датой уже опубликован. Для замены сначала отзовите его.', 409);
        return { document: documentDTO(existing) };
      }
      const id = randomUUID();
      run(`INSERT INTO billing_documents (id, tenant_id, invoice_id, kind, number, document_date, file_name, digest, content, size, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, tenantId, invoiceId, kind, number, documentDate, fileName, digest, content, content.length, stamp());
      audit(actor, tenantId, 'document.published', { id, invoiceId, kind, number, documentDate, digest });
      queue(tenantId, 'document_ready', id, 'Документ по подписке сервиса готов', `Документ № ${number} от ${documentDate} доступен в разделе «Подписка».`, invoiceId);
      return { document: documentDTO(get(`SELECT ${documentColumns} FROM billing_documents WHERE id = ?`, id)) };
    });
  }

  function revokeDocument(id, data, actor) {
    const reason = field(data, 'reason', { required: true });
    return transact(() => {
      const row = get(`SELECT ${documentColumns} FROM billing_documents WHERE id = ?`, id) ?? reject('Документ не найден.', 404);
      if (row.revoked_at) return { document: documentDTO(row) };
      run('UPDATE billing_documents SET revoked_at = ?, revoked_reason = ? WHERE id = ?', stamp(), reason, id);
      hideNotices('Документ отозван.', { dedupKey: `document_ready:${id}` });
      audit(actor, row.tenant_id, 'document.revoked', { id, reason });
      return { document: documentDTO(get(`SELECT ${documentColumns} FROM billing_documents WHERE id = ?`, id)) };
    });
  }

  function schedule() {
    const on = today();
    for (const row of all('SELECT * FROM billing_subscriptions')) {
      const current = subscriptionDTO(row, on);
      if (current.status !== row.last_status) {
        const transition = `${row.tenant_id}:${current.status}:${stamp()}`;
        if (row.last_status && ['restricted', 'ended'].includes(current.status)) {
          queue(row.tenant_id, `access_${current.status}`, transition, 'Доступ к сервису изменён', 'Для проверки срока подписки и счетов откройте раздел «Подписка».');
        }
        if (['restricted', 'ended'].includes(row.last_status) && current.canWrite) {
          queue(row.tenant_id, 'access_restored', transition, 'Доступ к сервису восстановлен', `Рабочий доступ действует до ${current.accessUntil}.`);
        }
        run('UPDATE billing_subscriptions SET last_status = ? WHERE tenant_id = ?', current.status, row.tenant_id);
        audit(null, row.tenant_id, 'subscription.status_changed', { from: row.last_status || null, to: current.status });
      }
      if (current.status === 'grace' && dayDifference(on, current.graceUntil) <= 2) {
        queue(row.tenant_id, 'access_ending', `${row.tenant_id}:${current.graceUntil}`, 'Истекает льготный период сервиса', `Рабочий доступ будет ограничен ${current.graceUntil}.`);
      }
      if (!current.cancelAt && identity.organizationById(row.tenant_id)?.status === 'active') issueInvoice(row.tenant_id, null, true);
    }
    const pending = all('SELECT * FROM billing_invoice_balances WHERE void_at IS NULL AND paid_kopecks < amount_kopecks');
    for (const row of pending) {
      const org = identity.organizationById(row.tenant_id);
      if (org?.status !== 'active') continue;
      const days = dayDifference(on, row.due_date);
      const kind = days < 0 ? 'invoice_overdue' : days <= 1 ? 'invoice_due_1' : days <= 7 ? 'invoice_due_7' : '';
      if (!kind) continue;
      if (kind === 'invoice_due_7' && DATE_FORMAT.format(new Date(row.issued_at)) === on) continue;
      if (days <= 1) {
        const kinds = days < 0 ? ['invoice_due_7', 'invoice_due_1'] : ['invoice_due_7'];
        hideNotices('Доступно более новое напоминание.', { invoiceId: row.id, kinds });
      }
      const subject = days < 0 ? `Просрочен счёт ${row.reference}` : `Приближается срок оплаты счёта ${row.reference}`;
      queue(row.tenant_id, kind, row.id, subject, `Срок оплаты ${row.due_date}. К оплате ${renderAmount(row.amount_kopecks - row.paid_kopecks)}.`, row.id);
    }
  }

  async function sendPending() {
    if (!deliver) return;
    for (let sent = 0; sent < 25; sent += 1) {
      const row = transact(() => {
        run(`UPDATE billing_notifications SET status = CASE WHEN hidden_reason IS NULL THEN 'queued' ELSE 'skipped' END,
            last_error = COALESCE(hidden_reason, 'Повтор после прерванной отправки.')
          WHERE status = 'sending' AND next_attempt_at <= ?`, stamp());
        const pending = get(`SELECT * FROM billing_notifications WHERE status = 'queued' AND hidden_reason IS NULL
          AND next_attempt_at <= ? ORDER BY created_at, id LIMIT 1`, stamp());
        if (!pending) return null;
        const expiry = new Date(now().getTime() + 10 * 60_000).toISOString();
        const claimed = get("UPDATE billing_notifications SET status = 'sending', next_attempt_at = ?, attempts = attempts + 1 WHERE id = ? RETURNING *", expiry, pending.id);
        if (REMINDER_KINDS.has(claimed.kind)) {
          const invoice = invoiceRow(claimed.invoice_id);
          if (invoice.void_at || invoice.amount_kopecks === invoice.paid_kopecks) {
            run(`UPDATE billing_notifications SET status = 'skipped', hidden_reason = 'Счёт закрыт.', last_error = 'Счёт закрыт.'
              WHERE id = ?`, claimed.id);
            return { skipped: true };
          }
        }
        return claimed;
      });
      if (!row) return;
      if (row.skipped) continue;
      try {
        const messageId = publicURL ? `<billing-${row.id}@${publicURL.hostname}>` : undefined;
        await deliver({ recipient: row.recipient, subject: row.subject, text: row.message, messageId });
        run("UPDATE billing_notifications SET status = 'sent', sent_at = ?, last_error = '' WHERE id = ? AND status = 'sending' AND attempts = ?", stamp(), row.id, row.attempts);
      } catch {
        const retryAt = new Date(now().getTime() + 5 * 60_000 * 2 ** (row.attempts - 1)).toISOString();
        run(`UPDATE billing_notifications SET status = CASE WHEN hidden_reason IS NULL THEN ? ELSE 'skipped' END,
            next_attempt_at = ?, last_error = COALESCE(hidden_reason, 'Ошибка отправки по SMTP.')
          WHERE id = ? AND status = 'sending' AND attempts = ?`,
          row.attempts >= 5 ? 'failed' : 'queued', retryAt, row.id, row.attempts);
      }
    }
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      transact(schedule);
      await sendPending();
    } finally {
      ticking = false;
    }
  }

  function customerNotices(tenantId) {
    return all(`SELECT id, subject, message, created_at AS createdAt FROM billing_visible_notices
      WHERE tenant_id = ? ORDER BY created_at DESC, id LIMIT 25`, tenantId);
  }

  function customer(tenantId) {
    organization(tenantId);
    const subscription = access(tenantId);
    const invoices = invoiceRows(tenantId).reverse().map(invoiceDTO);
    const payments = all('SELECT * FROM billing_payment_balances WHERE tenant_id = ? ORDER BY occurred_at DESC', tenantId).map((row) => ({
      id: row.id, occurredAt: row.occurred_at, amountKopecks: row.amount_kopecks, refundedKopecks: row.refunded_kopecks,
      availableKopecks: availableBalance(row), currency: CURRENCY,
    }));
    const notices = customerNotices(tenantId);
    return { subscription, invoices, seller: sellerProfile(), payments, documents: documents(tenantId), notices };
  }

  function monthly() {
    const currentMonth = `${today().slice(0, 7)}-01`;
    const months = Array.from({ length: 12 }, (_, index) => addMonths(currentMonth, index - 11, 1).slice(0, 7));
    const from = new Date(`${months[0]}-01T00:00:00+03:00`).toISOString();
    const groups = new Map(months.map((month) => [month, { month, billedKopecks: 0, paidKopecks: 0, refundedKopecks: 0, receivedKopecks: 0 }]));
    const operations = all(`SELECT issued_at AS at, amount_kopecks AS kopecks, 'billedKopecks' AS kind FROM billing_invoices WHERE issued_at >= ? AND void_at IS NULL
      UNION ALL SELECT occurred_at, amount_kopecks, 'paidKopecks' FROM billing_payments WHERE occurred_at >= ?
      UNION ALL SELECT occurred_at, amount_kopecks, 'refundedKopecks' FROM billing_refunds WHERE occurred_at >= ?`, from, from, from);
    for (const { at, kopecks, kind } of operations) {
      const group = groups.get(DATE_FORMAT.format(new Date(at)).slice(0, 7));
      if (group) group[kind] += kopecks;
    }
    return [...groups.values()].map((group) => ({ ...group, receivedKopecks: group.paidKopecks - group.refundedKopecks }));
  }

  function summary() {
    const statuses = all('SELECT * FROM billing_subscriptions').map((row) => subscriptionDTO(row));
    const invoices = get(`SELECT count(*) AS count, COALESCE(sum(amount_kopecks - paid_kopecks), 0) AS remainder
      FROM billing_invoice_balances WHERE void_at IS NULL AND amount_kopecks > paid_kopecks`);
    const payments = get(`SELECT COALESCE(sum(amount_kopecks - refunded_kopecks), 0) AS received,
      COALESCE(sum(CASE WHEN tenant_id IS NULL AND amount_kopecks > refunded_kopecks THEN 1 ELSE 0 END), 0) AS unmatched
      FROM billing_payment_balances`);
    const notifications = get("SELECT count(*) AS count FROM billing_notifications WHERE status IN ('queued', 'failed', 'sending')");
    return {
      activeSubscriptions: statuses.filter(({ status }) => ['active', 'trial'].includes(status)).length,
      pastDueSubscriptions: statuses.filter(({ status }) => ['grace', 'restricted'].includes(status)).length,
      openInvoices: invoices.count, outstandingKopecks: invoices.remainder, receivedKopecks: payments.received,
      unmatchedPayments: payments.unmatched, pendingNotifications: notifications.count,
      deliveryConfigured: Boolean(deliver), sellerReady: sellerReady(sellerProfile()),
    };
  }

  function handle({ path, method, body = {}, actor }) {
    const route = Array.isArray(path) ? `/${path.join('/')}` : path.split('?')[0];
    const match = /^(?:\/api\/platform)?\/(plans|subscriptions|invoices|payments|notifications|settings|documents)(?:\/([^/]+))?(?:\/([^/]+))?\/?$/.exec(route);
    if (!match) return undefined;
    const [, resource, id, action] = match;
    const reads = method === 'GET';
    const restrictedRead = ['settings', 'notifications'].includes(resource);
    const roles = reads && !restrictedRead ? [...FINANCE_ROLES, 'viewer'] : FINANCE_ROLES;
    if (!roles.includes(actor?.platformRole)) reject('Для этого раздела нужны финансовые права.', actor ? 403 : 401);
    if (!reads && (typeof body !== 'object' || !body || Array.isArray(body))) reject('Передайте объект JSON.');
    if (resource === 'plans' && !id) {
      if (reads) return { plans: all('SELECT *, max(version) OVER (PARTITION BY code) AS latest_version FROM billing_plans ORDER BY code, version DESC').map((row) => planDTO(row, row.latest_version)) };
      if (method === 'POST') return savePlan(body, actor);
    }
    if (resource === 'subscriptions') {
      if (reads && !id) return { subscriptions: all('SELECT * FROM billing_subscriptions ORDER BY created_at DESC').map((row) => subscriptionDTO(row)) };
      if (reads && id && !action) {
        organization(id);
        const row = subscriptionRow(id);
        return { subscription: row ? subscriptionDTO(row) : null };
      }
      if (method === 'POST' && !id) return configureSubscription(body, actor);
      if (method === 'POST' && id && ['cancel', 'resume', 'extend'].includes(action)) return changeSubscription(id, action, body, actor);
    }
    if (resource === 'invoices') {
      if (reads && !id) return { invoices: all('SELECT * FROM billing_invoice_balances ORDER BY issued_at DESC, id').map(invoiceDTO) };
      if (reads && id && !action) return { invoice: invoiceDTO(invoiceRow(id)) };
      if (method === 'POST' && !id) {
        const tenantId = field(body, 'tenantId', { required: true, max: 120 });
        return transact(() => ({ invoice: issueInvoice(tenantId, actor) }));
      }
      if (method === 'POST' && id && action === 'void') return voidInvoice(id, body, actor);
    }
    if (resource === 'payments') {
      if (reads && !id) return {
        payments: all('SELECT * FROM billing_payment_balances ORDER BY occurred_at DESC, id').map(paymentDTO),
        refunds: all('SELECT * FROM billing_refunds ORDER BY occurred_at DESC, id').map(refundDTO),
      };
      if (method === 'POST' && !id) return manualPayment(body, actor);
      if (method === 'POST' && id === 'import' && !action) return importBank(body, actor);
      if (method === 'POST' && id && action === 'allocate') return allocatePayment(id, body, actor);
      if (method === 'POST' && id && action === 'refund') return recordRefund(id, body, actor);
    }
    if (resource === 'notifications') {
      if (reads && !id) return { notifications: all('SELECT * FROM billing_notifications ORDER BY created_at DESC, id LIMIT 1000').map(notificationDTO) };
      if (method === 'POST' && id && action === 'retry') return retryNotification(id, actor);
    }
    if (resource === 'documents') {
      if (reads && !id) return { documents: documents() };
      if (method === 'POST' && !id) return addDocument(body, actor);
      if (method === 'POST' && id && action === 'revoke') return revokeDocument(id, body, actor);
    }
    if (resource === 'settings' && !id) {
      if (reads) return { seller: sellerProfile(), deliveryConfigured: Boolean(deliver) };
      if (method === 'PUT') {
        if (actor.platformRole !== 'owner') reject('Менять реквизиты продавца может только владелец платформы.', 403);
        return saveSeller(body, actor);
      }
    }
    return undefined;
  }

  return { handle, access, revision, customer, customerNotices, documents, document, summary, monthly, importSberPayments, tick };
}
