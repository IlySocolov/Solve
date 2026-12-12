import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { serviceUsesInvoicePayment } from '../shared/service-payments.mjs';
import { RequestError, storedOrderStatus } from './orders.mjs';
import { alfaSbpProvider } from './alfa-sbp-provider.mjs';
import { sberSbpProvider } from './sber-sbp-provider.mjs';
import { tbankSbpProvider } from './tbank-sbp-provider.mjs';
import { tochkaSbpProvider } from './tochka-sbp-provider.mjs';
import { vtbSbpProvider } from './vtb-sbp-provider.mjs';
import { yookassaSbpProvider } from './yookassa-sbp-provider.mjs';

const active = "status IN ('creating', 'pending', 'review')";
const payable = new Set(['scheduled', 'queued', 'in_progress', 'waiting', 'ready']);
const rejectedBankStates = new Set(['REJECTED', 'AUTH_FAIL', 'CANCELED', 'REVERSED']);
const unresolvedBankStates = new Set(['NEW', 'FORM_SHOWED', 'PREAUTHORIZING', 'AUTHORIZING', 'PAY_CHECKING',
  'AUTHORIZED', 'CONFIRMING', 'CONFIRM_CHECKING']);
const providers = {
  tbank: { connect: tbankSbpProvider, merchantField: 'terminalKey', secretField: 'password',
    merchantPattern: /^[A-Za-z\d][A-Za-z\d_-]{0,63}$/, minimumKopecks: 1_000, maximumKopecks: 100_000_000, lifetime: 15 * 60_000 },
  yookassa: { connect: yookassaSbpProvider, merchantField: 'shopId', secretField: 'secretKey',
    merchantPattern: /^\d{1,20}$/, minimumKopecks: 100, maximumKopecks: 70_000_000, lifetime: 60 * 60_000 },
  alfa: { connect: alfaSbpProvider, merchantField: 'username', secretField: 'password',
    merchantPattern: /^[A-Za-z\d][A-Za-z\d@._-]{0,127}$/, minimumKopecks: 1, maximumKopecks: 100_000_000, lifetime: 15 * 60_000 },
  sber: { connect: sberSbpProvider, merchantField: 'username', secretField: 'password',
    merchantPattern: /^[A-Za-z\d_-]{1,30}$/, secretPattern: /^[ -~]{1,36}$/,
    extended: true, reconcilesWithoutLink: true, minimumKopecks: 1, maximumKopecks: 100_000_000, lifetime: 15 * 60_000 },
  tochka: { connect: tochkaSbpProvider, merchantField: 'merchantId', secretField: 'accessToken',
    merchantPattern: /^[A-Za-z\d]{1,12}$/, secretPattern: /^[A-Za-z\d._~+/=-]{16,8192}$/,
    extraFields: { account: { pattern: /^\d{20}$/ }, bic: { pattern: /^\d{9}$/ } },
    extended: true, reconcilesWithoutLink: true, minimumKopecks: 1, maximumKopecks: 100_000_000, lifetime: 15 * 60_000 },
  vtb: { connect: vtbSbpProvider, merchantField: 'clientId', secretField: 'clientSecret',
    merchantPattern: /^[A-Za-z\d._-]{1,110}(?:@ext\.vtb\.ru)?$/i, secretPattern: /^[^\p{Cc}\p{Cf}]{1,512}$/u,
    extraFields: { merchantId: { pattern: /^[A-Za-z\d._-]{1,128}$/, optional: true } },
    extended: true, reconcilesWithoutLink: true, minimumKopecks: 1, maximumKopecks: 100_000_000, lifetime: 20 * 60_000 },
};
const secretPattern = /^[^\p{Cc}\p{Cf}]{1,255}$/u;
const leaseTime = 30_000;
const normalPoll = 7_000;
const reviewPoll = 60_000;

function amountDue(order) {
  const status = storedOrderStatus(order);
  if ((!payable.has(status) && !(order.enterprise === 'service' && status === 'delivered')) ||
      (order.enterprise === 'service' && serviceUsesInvoicePayment(order)) ||
      order.items?.some(({ approval }) => approval === 'pending')) {
    throw new RequestError(409, 'Для этого заказа сейчас нельзя создать ссылку СБП.', 'SBP_ORDER_UNSUPPORTED');
  }
  const amount = Math.round(order.total * 100) - Math.round(order.paid * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 10_000_000_000) {
    throw new RequestError(409, 'Проверьте остаток к оплате по заказу.', 'SBP_AMOUNT_INVALID');
  }
  return amount;
}

function publicOperation(row, now) {
  if (!row) return null;
  const { id, orderId, provider, amountKopecks, status, expiresAt, paymentId, updatedAt } = row;
  return { id, orderId, provider, amountKopecks, status, expiresAt, paymentId, updatedAt,
    url: status === 'pending' && Date.parse(expiresAt) > now ? row.url : null };
}

function connectionIdentity(row) {
  // A rollback can write the legacy columns. Its version increment retires the extension.
  if (row.extension) {
    try {
      const { version, provider, merchantId } = JSON.parse(row.extension);
      if (version === row.version && Object.hasOwn(providers, provider) && providers[provider].extended &&
          typeof merchantId === 'string' && providers[provider].merchantPattern.test(merchantId)) {
        return { provider, merchantId };
      }
    } catch { /* Fall back to the legacy connection. */ }
  }
  if (row.terminalKey) return { provider: 'tbank', merchantId: row.terminalKey };
  return { provider: row.provider, merchantId: row.merchantId };
}

function connectionAad(provider, merchantId) {
  return Buffer.from(`solve-sbp-${provider}:${merchantId}`);
}

function sealedPassword(password, key, provider, merchantId) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(connectionAad(provider, merchantId));
  const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function connectionCredentials(row, key) {
  try {
    const { provider, merchantId } = connectionIdentity(row);
    const { merchantField, secretField, extraFields } = providers[provider];
    const encrypted = Buffer.from(row.encryptedPassword);
    const decipher = createDecipheriv('aes-256-gcm', key(), encrypted.subarray(0, 12))
      .setAAD(connectionAad(provider, merchantId)).setAuthTag(encrypted.subarray(12, 28));
    const decrypted = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8');
    const { password, extras } = extraFields ? JSON.parse(decrypted) : { password: decrypted };
    return { [merchantField]: merchantId, [secretField]: password, ...extras };
  } catch {
    throw new RequestError(409, 'Не удалось прочитать подключение СБП. Проверьте настройки.', 'SBP_BANK_CONFIGURATION_UNREADABLE');
  }
}

function providerFor(row, key, fetcher) {
  const { provider } = connectionIdentity(row);
  const credentials = connectionCredentials(row, key);
  return providers[provider].connect(credentials, fetcher);
}

function readConnectionInput(input) {
  const valid = input && typeof input === 'object' && !Array.isArray(input);
  if (valid && Object.keys(input).length === 1 && input.disconnect === true) return null;
  const explicitProvider = valid && Object.hasOwn(input, 'provider');
  const provider = explicitProvider ? input.provider : 'tbank';
  const definition = typeof provider === 'string' && Object.hasOwn(providers, provider) ? providers[provider] : null;
  const merchantId = valid && definition && input[definition.merchantField];
  const password = valid && definition && input[definition.secretField];
  const fields = Object.entries(definition?.extraFields ?? {});
  const allowed = new Set([...(explicitProvider ? ['provider'] : []), definition?.merchantField,
    definition?.secretField, 'sellerInn', ...fields.map(([name]) => name)]);
  const invalidExtra = fields.some(([name, { pattern, optional }]) => {
    const value = input[name];
    return !(optional && (value === undefined || value === '')) && (typeof value !== 'string' || !pattern.test(value));
  });
  if (!valid || !definition || Object.keys(input).some((name) => !allowed.has(name)) || invalidExtra ||
      typeof merchantId !== 'string' || !definition.merchantPattern.test(merchantId) || typeof password !== 'string' ||
      password !== password.trim() || !(definition.secretPattern ?? secretPattern).test(password) ||
      typeof input.sellerInn !== 'string' || !/^\d{10}(?:\d{2})?$/.test(input.sellerInn)) {
    throw new RequestError(400, 'Проверьте реквизиты провайдера СБП и ИНН продавца.', 'SBP_BANK_SETTINGS_INVALID');
  }
  const extras = Object.fromEntries(fields.flatMap(([name]) => input[name] ? [[name, input[name]]] : []));
  return { provider, merchantId, credential: definition.extraFields ? JSON.stringify({ password, extras }) : password,
    sellerInn: input.sellerInn };
}

export function createBranchSbpCheckout(db, { secretKey, transact, getOrder, issuerInn, recordPayment, guardBeforeStart, afterPayment,
  fetcher, clock = Date.now }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS branch_sbp_checkout_settings (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      version INTEGER NOT NULL, terminal_key TEXT, seller_inn TEXT, password BLOB, checked_at TEXT,
      provider TEXT NOT NULL DEFAULT 'tbank', merchant_id TEXT, provider_extension TEXT
    ) STRICT;
    INSERT OR IGNORE INTO branch_sbp_checkout_settings (singleton, version) VALUES (1, 0);
    CREATE TABLE IF NOT EXISTS branch_sbp_checkout_operations (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, actor TEXT NOT NULL,
      amount_kopecks INTEGER NOT NULL CHECK (amount_kopecks > 0), bank_payment_id TEXT UNIQUE,
      provider_url TEXT UNIQUE, status TEXT NOT NULL CHECK (status IN ('creating', 'pending', 'paid', 'expired', 'failed', 'review')),
      payment_id TEXT UNIQUE, initialization_sent INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, expires_at TEXT NOT NULL,
      next_check_at INTEGER NOT NULL, lease TEXT, lease_until INTEGER NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT 'tbank'
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS branch_sbp_checkout_active_order
      ON branch_sbp_checkout_operations (order_id) WHERE ${active};
    CREATE INDEX IF NOT EXISTS branch_sbp_checkout_order ON branch_sbp_checkout_operations (order_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS branch_sbp_checkout_due ON branch_sbp_checkout_operations (next_check_at) WHERE ${active};
  `);
  const settingsColumns = db.prepare('PRAGMA table_info(branch_sbp_checkout_settings)');
  const operationColumns = db.prepare('PRAGMA table_info(branch_sbp_checkout_operations)');
  const hasColumn = (columns, name) => columns.all().some((column) => column.name === name);
  if (!hasColumn(settingsColumns, 'provider') || !hasColumn(settingsColumns, 'merchant_id') ||
      !hasColumn(settingsColumns, 'provider_extension') || !hasColumn(operationColumns, 'provider')) {
    transact(() => {
      if (!hasColumn(settingsColumns, 'provider')) {
        db.exec("ALTER TABLE branch_sbp_checkout_settings ADD COLUMN provider TEXT NOT NULL DEFAULT 'tbank'");
      }
      if (!hasColumn(settingsColumns, 'merchant_id')) db.exec('ALTER TABLE branch_sbp_checkout_settings ADD COLUMN merchant_id TEXT');
      if (!hasColumn(settingsColumns, 'provider_extension')) db.exec('ALTER TABLE branch_sbp_checkout_settings ADD COLUMN provider_extension TEXT');
      if (!hasColumn(operationColumns, 'provider')) {
        db.exec("ALTER TABLE branch_sbp_checkout_operations ADD COLUMN provider TEXT NOT NULL DEFAULT 'tbank'");
      }
    });
  }
  const config = db.prepare(`SELECT version, provider, terminal_key AS terminalKey, merchant_id AS merchantId, seller_inn AS sellerInn,
    password AS encryptedPassword, checked_at AS checkedAt, provider_extension AS extension
    FROM branch_sbp_checkout_settings WHERE singleton = 1`);
  const storeConfig = db.prepare(`UPDATE branch_sbp_checkout_settings SET version = version + 1, provider = ?, terminal_key = ?,
    merchant_id = ?, seller_inn = ?, password = ?, provider_extension = ?, checked_at = NULL WHERE singleton = 1`);
  const setChecked = db.prepare(`UPDATE branch_sbp_checkout_settings SET checked_at = ? WHERE singleton = 1 AND version = ?`);
  const clearChecked = db.prepare(`UPDATE branch_sbp_checkout_settings SET checked_at = NULL
    WHERE singleton = 1 AND version = ? AND checked_at IS ?`);
  const columns = `id, order_id AS orderId, actor, provider, amount_kopecks AS amountKopecks, bank_payment_id AS bankPaymentId,
    provider_url AS url, status, payment_id AS paymentId, initialization_sent AS initSent,
    updated_at AS updatedAt, expires_at AS expiresAt, lease`;
  const latest = db.prepare(`SELECT ${columns} FROM branch_sbp_checkout_operations WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`);
  const find = db.prepare(`SELECT ${columns} FROM branch_sbp_checkout_operations WHERE id = ?`);
  const activeForOrder = db.prepare(`SELECT ${columns} FROM branch_sbp_checkout_operations WHERE order_id = ? AND ${active}`);
  const activeAny = db.prepare(`SELECT 1 FROM branch_sbp_checkout_operations WHERE ${active} LIMIT 1`);
  const managedPayment = db.prepare('SELECT 1 FROM branch_sbp_checkout_operations WHERE order_id = ? AND payment_id = ?');
  const create = db.prepare(`INSERT INTO branch_sbp_checkout_operations
    (id, order_id, actor, provider, amount_kopecks, status, created_at, updated_at, expires_at, next_check_at)
    VALUES (?, ?, ?, ?, ?, 'creating', ?, ?, ?, ?)`);
  const due = db.prepare(`SELECT id FROM branch_sbp_checkout_operations WHERE ${active} AND next_check_at <= ? AND lease_until <= ?
    ORDER BY next_check_at LIMIT 8`);
  const claim = db.prepare(`UPDATE branch_sbp_checkout_operations SET lease = ?, lease_until = ?
    WHERE id = ? AND ${active} AND next_check_at <= ? AND lease_until <= ?`);
  const sent = db.prepare('UPDATE branch_sbp_checkout_operations SET initialization_sent = 1 WHERE id = ? AND lease = ?');
  const setBank = db.prepare(`UPDATE branch_sbp_checkout_operations
    SET bank_payment_id = ?, provider_url = COALESCE(?, provider_url) WHERE id = ? AND lease = ?`);
  const complete = db.prepare(`UPDATE branch_sbp_checkout_operations SET status = ?, provider_url = ?, payment_id = ?,
    updated_at = ?, next_check_at = ?, lease = NULL, lease_until = 0 WHERE id = ? AND lease = ?`);

  const iso = () => new Date(clock()).toISOString();
  const hasPending = () => Boolean(activeAny.get());

  function settings({ includeDetails = false } = {}) {
    const row = config.get();
    const { provider, merchantId } = connectionIdentity(row);
    const { merchantField, minimumKopecks, maximumKopecks, extraFields } = providers[provider];
    const configured = Boolean(merchantId && row.encryptedPassword);
    let details = {};
    if (includeDetails && configured && extraFields) {
      try {
        const credentials = connectionCredentials(row, secretKey);
        details = Object.fromEntries(Object.keys(extraFields).map((field) => [field, credentials[field] ?? null]));
      } catch { /* Allow replacement of unreadable credentials from the settings page. */ }
    }
    return { provider, configured, ready: configured && Boolean(row.checkedAt), [merchantField]: configured ? merchantId : null,
      sellerInn: row.sellerInn, checkedAt: row.checkedAt, pending: hasPending(), minimumKopecks, maximumKopecks, ...details };
  }

  function saveSettings(input) {
    const connection = readConnectionInput(input);
    return transact(() => {
      if (hasPending()) throw new RequestError(409, 'Сначала дождитесь завершения активных оплат СБП.', 'SBP_OPERATION_PENDING');
      const existing = config.get();
      if (!connection) {
        const { provider } = connectionIdentity(existing);
        storeConfig.run(providers[provider].extended ? 'tbank' : provider, null, null, null, null, null);
      } else {
        const { provider, merchantId, credential, sellerInn } = connection;
        const extension = providers[provider].extended ? JSON.stringify({ version: existing.version + 1, provider, merchantId }) : null;
        storeConfig.run(extension ? 'tbank' : provider, provider === 'tbank' ? merchantId : null,
          extension || provider === 'tbank' ? null : merchantId, sellerInn,
          sealedPassword(credential, secretKey(), provider, merchantId), extension);
      }
      return settings({ includeDetails: true });
    });
  }

  async function checkConnection(authorizeResult) {
    const row = config.get();
    if (!connectionIdentity(row).merchantId || !row.encryptedPassword) {
      throw new RequestError(409, 'Сначала сохраните подключение СБП.', 'SBP_BANK_NOT_CONFIGURED');
    }
    try {
      await providerFor(row, secretKey, fetcher).check();
    } catch (error) {
      authorizeResult?.();
      clearChecked.run(row.version, row.checkedAt);
      throw error;
    }
    authorizeResult?.();
    if (!setChecked.run(iso(), row.version).changes) {
      throw new RequestError(409, 'Настройки подключения изменились. Проверьте связь снова.', 'SBP_BANK_SETTINGS_CHANGED');
    }
    return settings({ includeDetails: true });
  }

  function view(orderId) {
    return { operation: publicOperation(latest.get(orderId), clock()) };
  }

  function guard(orderId, paymentId) {
    if (activeForOrder.get(orderId)) {
      throw new RequestError(409, 'По заказу есть незавершённая оплата СБП. Дождитесь ответа банка.', 'SBP_OPERATION_PENDING');
    }
    if (paymentId && managedPayment.get(orderId, paymentId)) {
      throw new RequestError(409, 'Для изменения этой оплаты нужна операция в банке.', 'SBP_PAYMENT_MANAGED');
    }
  }

  function finish(row, status, { url = row.url, paymentId = row.paymentId, delay = normalPoll } = {}) {
    return complete.run(status, url, paymentId, iso(), clock() + delay, row.id, row.lease).changes === 1;
  }

  function confirm(row) {
    const completed = transact(() => {
      if (find.get(row.id)?.lease !== row.lease) return false;
      const order = getOrder(row.orderId);
      if (amountDue(order) !== row.amountKopecks || issuerInn(order) !== config.get().sellerInn) return false;
      const paymentId = recordPayment({ ...row, actor: JSON.parse(row.actor) });
      if (typeof paymentId !== 'string' || !paymentId) throw new Error('The confirmed SBP payment is missing from the order.');
      return finish(row, 'paid', { paymentId });
    });
    if (completed) afterPayment?.();
    return completed;
  }

  async function advance(id) {
    const now = clock();
    if (!claim.run(randomUUID(), now + leaseTime, id, now, now).changes) return;
    let row = find.get(id);
    const overdue = Date.parse(row.expiresAt) <= now;
    try {
      const current = config.get();
      if (connectionIdentity(current).provider !== row.provider) {
        throw new RequestError(409, 'Провайдер заказа не совпадает с подключением СБП.', 'SBP_BANK_CONFIGURATION_UNREADABLE');
      }
      const provider = providerFor(current, secretKey, fetcher);
      const recovery = Boolean(row.initSent);
      if (!row.bankPaymentId) {
        if (!recovery && overdue) {
          finish(row, 'expired');
          return;
        }
        if (!recovery && !sent.run(row.id, row.lease).changes) return;
        const payment = recovery ? await provider.findPayment(row, { now }) : await provider.initialize(row, { now });
        const { bankPaymentId, url } = typeof payment === 'string' ? { bankPaymentId: payment } : payment ?? {};
        if (!bankPaymentId) {
          finish(row, !recovery ? 'failed' : overdue ? 'expired' : 'creating', { delay: normalPoll });
          return;
        }
        if (!setBank.run(bankPaymentId, url ?? null, row.id, row.lease).changes) return;
        row = { ...row, bankPaymentId, url: url ?? row.url };
      }
      const bankStatus = recovery ? await provider.status(row, { now }) : 'NEW';
      if (bankStatus === 'CONFIRMED') {
        try {
          if ((row.url || providers[row.provider].reconcilesWithoutLink) && confirm(row)) return;
        } catch {
          // Keep the reservation until the already confirmed payment can be recorded.
        }
        finish(row, 'review', { delay: reviewPoll });
      } else if (bankStatus === 'DEADLINE_EXPIRED') finish(row, 'expired');
      else if (rejectedBankStates.has(bankStatus)) finish(row, 'failed');
      else if (!unresolvedBankStates.has(bankStatus) || overdue) finish(row, 'review', { delay: reviewPoll });
      else {
        const url = row.url ?? await provider.qr(row);
        finish(row, 'pending', { url });
      }
    } catch (error) {
      const needsReview = overdue || row.status === 'review' || error.code === 'SBP_BANK_RESULT_MISMATCH' ||
        error.code === 'SBP_BANK_CONFIGURATION_UNREADABLE';
      finish(row, needsReview ? 'review' : row.status, { delay: needsReview ? reviewPoll : normalPoll });
    }
  }

  async function start({ orderId, actor, expectedUpdatedAt, requireEnabled }) {
    const id = transact(() => {
      const previous = activeForOrder.get(orderId);
      if (previous) return previous.id;
      requireEnabled();
      const { ready, provider, sellerInn, minimumKopecks, maximumKopecks } = settings();
      if (!ready) throw new RequestError(409, 'Подключите и проверьте СБП в настройках филиала.', 'SBP_BANK_NOT_READY');
      guardBeforeStart?.(orderId);
      const order = getOrder(orderId);
      if (order.updatedAt !== expectedUpdatedAt) {
        throw new RequestError(409, 'Заказ изменился. Обновите его перед оплатой.', 'ORDER_VERSION_CHANGED');
      }
      if (issuerInn(order) !== sellerInn) {
        throw new RequestError(409, 'ИНН продавца в заказе должен совпадать с ИНН в настройках СБП.', 'SBP_SELLER_MISMATCH');
      }
      const amount = amountDue(order);
      if (amount < minimumKopecks) {
        throw new RequestError(409, `Минимальная сумма оплаты через выбранного провайдера — ${minimumKopecks / 100} ₽.`, 'SBP_BALANCE_TOO_SMALL');
      }
      if (amount > maximumKopecks) {
        throw new RequestError(409, 'Остаток превышает предел суммы платежа провайдера СБП.', 'SBP_AMOUNT_INVALID');
      }
      const operationId = randomUUID();
      const now = clock();
      const timestamp = new Date(now).toISOString();
      const expiresAt = new Date(now + providers[provider].lifetime).toISOString();
      create.run(operationId, orderId, JSON.stringify(actor ?? null), provider, amount, timestamp, timestamp, expiresAt, now);
      return operationId;
    });
    await advance(id);
    return { operation: publicOperation(find.get(id), clock()) };
  }

  async function tick() {
    const now = clock();
    await Promise.all(due.all(now, now).map(({ id }) => advance(id)));
  }

  return { settings, saveSettings, checkConnection, view, start, guard, tick, hasPending };
}
