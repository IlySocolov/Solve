import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { optionalText, recordPayment, recordRefund, RequestError, requireText, storedOrderStatus } from './orders.mjs';
import { finalReceiptItems } from './receipt-order-items.mjs';

const providerAdapters = { kkt: ['atol'], sbp: ['sber', 'alfa'], card: ['upos'] };
const providerNames = { kkt: 'ККТ', sbp: 'СБП', card: 'терминал' };
const providerPlugins = { kkt: 'fiscal_receipts', sbp: 'sbp', card: 'fiscal_receipts' };
const methods = ['cash', 'sbp', 'card'];
const taxSystems = ['osn', 'usn-income', 'usn-expenses', 'eshn', 'patent', 'ausn-income', 'ausn-expenses'];
const vats = ['none', 'vat0', 'vat5', 'vat7', 'vat10', 'vat20', 'vat22'];
const faults = ['bank-timeout', 'bank-declined', 'kkt-offline'];
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const ledgerLimit = 200;
const validObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
const kopecks = (amount) => Math.round(amount * 100);
const latestRows = (query, orderId) => orderId == null ? query.all() : query.all(orderId);
const parse = ({ document }) => JSON.parse(document);
const pluginActive = (plugins, provider) => plugins ? plugins[providerPlugins[provider]] === true : true;
const requiresReceipt = (operation) => operation.receiptRequired !== false;

function requireDemoUuid(value, field) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new RequestError(400, `Проверьте поле «${field}».`);
  return value.toLowerCase();
}

function exactAmount(amount, allowZero = false) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || (!allowZero && amount === 0) ||
      amount > 100_000_000 || Math.abs(kopecks(amount) - amount * 100) > 1e-5) {
    throw new RequestError(400, allowZero ? 'Укажите сумму расчёта с точностью до копейки.'
      : 'Укажите положительную сумму с точностью до копейки.');
  }
  return kopecks(amount);
}

function defaultSettings() {
  return {
    seller: { name: '', inn: '', taxSystem: 'usn-income', vat: 'none' },
    providers: Object.fromEntries(Object.entries(providerAdapters).map(([id, [adapter]]) => [id, {
      adapter, enabled: false, lastCheckedAt: null, status: 'disabled', checkError: '', encryptedCredential: null,
    }])),
  };
}

function operationView({ fingerprint, bankResult, fault, ...operation }) {
  return operation;
}

function settingsView({ seller, providers }) {
  return {
    seller,
    providers: Object.fromEntries(Object.entries(providers).map(([key, { encryptedCredential, ...entry }]) => [key, {
      ...entry, secretMask: encryptedCredential ? '••••••••' : '',
    }])),
  };
}

function assertSeller(seller) {
  if (!hasSeller(seller)) {
    throw new RequestError(409, 'Заполните имя продавца и ИНН из 10 или 12 цифр в настройках оплаты.', 'DEMO_SELLER_INCOMPLETE');
  }
}

function hasSeller(seller) {
  return Boolean(seller.name && /^\d{10}(?:\d{2})?$/.test(seller.inn));
}

function bankOperationId(operation, provider) {
  return provider === 'sber' ? `sber-demo-${operation.id}`
    : provider === 'alfa' ? `alfa-demo-${operation.id}` : `upos-demo-${operation.id}`;
}

export function createDemoPayments(db, { secretKey } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_tender_settings (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      document TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS demo_tender_operations (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      order_id TEXT NOT NULL,
      document TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS demo_tender_operations_order ON demo_tender_operations (order_id);
    CREATE UNIQUE INDEX IF NOT EXISTS demo_tender_final_order ON demo_tender_operations (order_id)
      WHERE json_extract(document, '$.kind') = 'settlement' AND json_extract(document, '$.status') <> 'failed';
    CREATE TABLE IF NOT EXISTS demo_tender_receipts (
      operation_id TEXT PRIMARY KEY REFERENCES demo_tender_operations (id),
      order_id TEXT NOT NULL,
      document TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS demo_tender_receipts_order ON demo_tender_receipts (order_id);
    CREATE TABLE IF NOT EXISTS demo_tender_shifts (
      id TEXT PRIMARY KEY,
      opened_at TEXT NOT NULL,
      closed_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS demo_tender_one_open_shift ON demo_tender_shifts ((1)) WHERE closed_at IS NULL;
  `);
  const loadSettings = db.prepare('SELECT document FROM demo_tender_settings WHERE singleton = 1');
  const storeSettings = db.prepare(`INSERT INTO demo_tender_settings VALUES (1, ?)
    ON CONFLICT(singleton) DO UPDATE SET document = excluded.document`);
  const lastShift = db.prepare('SELECT id, opened_at AS openedAt, closed_at AS closedAt FROM demo_tender_shifts ORDER BY rowid DESC LIMIT 1');
  const openShift = db.prepare('INSERT INTO demo_tender_shifts VALUES (?, ?, NULL)');
  const closeShift = db.prepare('UPDATE demo_tender_shifts SET closed_at = ? WHERE id = ? AND closed_at IS NULL');
  const insertOperation = db.prepare('INSERT INTO demo_tender_operations VALUES (?, ?, ?, ?)');
  const updateOperation = db.prepare('UPDATE demo_tender_operations SET document = ? WHERE id = ?');
  const findOperation = db.prepare('SELECT document FROM demo_tender_operations WHERE id = ?');
  const findRequest = db.prepare('SELECT document FROM demo_tender_operations WHERE request_id = ?');
  const paymentHistory = db.prepare('SELECT 1 FROM demo_tender_operations LIMIT 1');
  const allOperations = db.prepare('SELECT document FROM demo_tender_operations ORDER BY rowid DESC');
  const orderOperations = db.prepare('SELECT document FROM demo_tender_operations WHERE order_id = ? ORDER BY rowid DESC');
  const findFinal = db.prepare(`SELECT document FROM demo_tender_operations WHERE order_id = ?
    AND json_extract(document, '$.kind') = 'settlement' AND json_extract(document, '$.status') <> 'failed'`);
  const orderPending = db.prepare(`SELECT 1 FROM demo_tender_operations
    WHERE order_id = ? AND (json_extract(document, '$.status') = 'pending'
      OR (json_extract(document, '$.status') = 'confirmed'
        AND CASE WHEN json_extract(document, '$.kind') = 'settlement' THEN json_extract(document, '$.orderClosedAt') IS NULL
          ELSE json_extract(document, '$.nativeLedgerId') IS NULL END)) LIMIT 1`);
  const insertReceipt = db.prepare(`INSERT INTO demo_tender_receipts VALUES (?, ?, ?)
    ON CONFLICT(operation_id) DO UPDATE SET document = excluded.document`);
  const findReceipt = db.prepare('SELECT document FROM demo_tender_receipts WHERE operation_id = ?');
  const allReceipts = db.prepare('SELECT document FROM demo_tender_receipts ORDER BY rowid DESC');
  const orderReceipts = db.prepare('SELECT document FROM demo_tender_receipts WHERE order_id = ? ORDER BY rowid DESC');
  const pendingOrderReceipt = db.prepare(`SELECT 1 FROM demo_tender_receipts WHERE order_id = ?
    AND json_extract(document, '$.status') = 'pending' LIMIT 1`);
  const pendingFiscalReceipt = db.prepare(`SELECT 1 FROM demo_tender_receipts
    WHERE json_extract(document, '$.status') = 'pending' LIMIT 1`);
  let lookupOrder;
  let recoverableFiscalOperations;

  function settings() {
    const row = loadSettings.get();
    return row ? parse(row) : defaultSettings();
  }

  function credentialKey() {
    const key = typeof secretKey === 'function' ? secretKey() : secretKey;
    if (!(key instanceof Uint8Array) || key.byteLength !== 32) {
      throw new RequestError(503, 'Хранилище тестовых реквизитов недоступно. Проверьте конфигурацию SOLVE.');
    }
    return key;
  }

  function encryptCredential(provider, credential) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', credentialKey(), iv).setAAD(Buffer.from(`demo-tender:${provider}`));
    const encrypted = Buffer.concat([cipher.update(credential, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  }

  function assertCredentialReadable(provider, encoded) {
    if (!encoded) return;
    const bytes = Buffer.from(encoded, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', credentialKey(), bytes.subarray(0, 12))
      .setAAD(Buffer.from(`demo-tender:${provider}`)).setAuthTag(bytes.subarray(12, 28));
    decipher.update(bytes.subarray(28));
    decipher.final();
  }

  function shiftState() {
    const row = lastShift.get();
    return row ? { ...row, open: row.closedAt == null } : { id: null, open: false, openedAt: null, closedAt: null };
  }

  function hasHistory() {
    return Boolean(paymentHistory.get() || lastShift.get());
  }

  function hasFiscalRecovery() {
    if (pendingFiscalReceipt.get()) return true;
    recoverableFiscalOperations ??= db.prepare(`SELECT 1 FROM demo_tender_operations AS operation
      LEFT JOIN orders ON orders.id = operation.order_id
      WHERE json_extract(operation.document, '$.receiptRequired') IS NOT 0 AND (
        json_extract(operation.document, '$.status') = 'pending'
        OR (json_extract(operation.document, '$.status') = 'confirmed'
          AND COALESCE(json_extract(orders.document, '$.status'), '') NOT IN ('closed', 'delivered', 'cancelled')
          AND json_extract(operation.document, '$.kind') IN ('prepayment', 'settlement'))
      ) LIMIT 1`);
    return Boolean(recoverableFiscalOperations.get());
  }

  function paymentCapabilities(plugins, current = settings()) {
    const fiscalEnabled = pluginActive(plugins, 'kkt');
    const fiscalConnection = current.providers.kkt.status;
    const fiscalStatus = !fiscalEnabled ? 'disabled' : fiscalConnection === 'error' ? 'error'
      : fiscalConnection === 'ready' && hasSeller(current.seller) ? 'ready' : 'needs_setup';
    return {
      methods: { cash: true,
        card: pluginActive(plugins, 'card') && current.providers.card.status === 'ready',
        sbp: pluginActive(plugins, 'sbp') && current.providers.sbp.status === 'ready' },
      fiscalMode: fiscalEnabled ? 'demo' : 'tracking', fiscalStatus, prepayment: fiscalEnabled,
      shiftOpen: shiftState().open, fiscalRecovery: !fiscalEnabled && hasFiscalRecovery(),
    };
  }

  function advances(orderId, order) {
    const linked = orderOperations.all(orderId).map(parse).filter(({ kind, nativeLedgerId, status }) =>
      kind === 'prepayment' && nativeLedgerId && status === 'confirmed');
    const payments = new Map((order.payments ?? []).map((payment) => [payment.id, payment]));
    const refunds = new Map();
    for (const { paymentId, amount } of order.refunds ?? []) {
      refunds.set(paymentId, (refunds.get(paymentId) ?? 0) + kopecks(amount));
    }
    const appliedAdvances = linked.flatMap((operation) => {
      const { id: operationId, nativeLedgerId: paymentId, method } = operation;
      const payment = payments.get(paymentId);
      const amountKopecks = payment ? kopecks(payment.amount) - (refunds.get(paymentId) ?? 0) : 0;
      return amountKopecks > 0 ? [{ operationId, paymentId, method, amountKopecks }] : [];
    });
    return { hasPrepayment: linked.length > 0, appliedAdvances,
      prepaidKopecks: appliedAdvances.reduce((total, { amountKopecks }) => total + amountKopecks, 0) };
  }

  function getSettlement(orderId, order) {
    const final = findFinal.get(orderId);
    const { hasPrepayment, prepaidKopecks } = advances(orderId, order);
    const { operation: finalOperation, receipt: finalReceipt } = final ? response(parse(final)) : {};
    return { hasPrepayment, prepaidKopecks, balanceKopecks: Math.max(0, kopecks(order.total) - kopecks(order.paid)),
      finalOperation: finalOperation ?? null, finalReceipt: finalReceipt ?? null };
  }

  function reconcile(operations, receipts) {
    let ledgerKopecks = 0;
    let bankKopecks = 0;
    let cashKopecks = 0;
    let fiscalKopecks = 0;
    let expectedFiscalKopecks = 0;
    let pendingOperations = 0;
    let pendingReceipts = 0;
    let ledgerMismatches = 0;
    const orderCache = new Map();
    for (const operation of operations) {
      const { orderId, nativeLedgerId, kind, method, amountKopecks, status, bankResult } = operation;
      const sign = kind === 'refund' ? -1 : 1;
      if (status === 'pending' || (kind === 'settlement' && status === 'confirmed' && !operation.orderClosedAt)) ++pendingOperations;
      if (bankResult === 'confirmed') bankKopecks += sign * amountKopecks;
      if (method === 'cash' && status === 'confirmed') cashKopecks += sign * amountKopecks;
      if (status !== 'confirmed' || !amountKopecks) continue;
      lookupOrder ??= db.prepare('SELECT document FROM orders WHERE id = ? LIMIT 1');
      if (!orderCache.has(orderId)) {
        const row = lookupOrder.get(orderId);
        orderCache.set(orderId, row ? parse(row) : null);
      }
      const order = orderCache.get(orderId);
      const entries = kind === 'refund' ? order?.refunds : order?.payments;
      const entry = entries?.find(({ id }) => id === nativeLedgerId);
      if (entry) {
        const signedAmount = sign * kopecks(entry.amount);
        ledgerKopecks += signedAmount;
        if (requiresReceipt(operation)) expectedFiscalKopecks += signedAmount;
      }
      if (!entry || kopecks(entry.amount) !== amountKopecks || entry.method !== method) ++ledgerMismatches;
    }
    for (const receipt of receipts) {
      if (receipt.status === 'pending') ++pendingReceipts;
      else fiscalKopecks += (receipt.kind === 'refund' ? -1 : 1) * (receipt.paymentKopecks ?? receipt.amountKopecks);
    }
    return { ledgerKopecks, bankKopecks, cashKopecks, fiscalKopecks, expectedFiscalKopecks, pendingOperations, pendingReceipts, ledgerMismatches };
  }

  function state(orderId = null, plugins) {
    const current = settings();
    const operations = latestRows(orderId == null ? allOperations : orderOperations, orderId).map(parse);
    const receipts = latestRows(orderId == null ? allReceipts : orderReceipts, orderId).map(parse);
    return { demo: true, ...settingsView(current), shift: shiftState(), capabilities: paymentCapabilities(plugins, current),
      operations: operations.slice(0, ledgerLimit).map(operationView), receipts: receipts.slice(0, ledgerLimit),
      reconciliation: reconcile(operations, receipts) };
  }

  function saveSettings(input, _now, plugins) {
    if (!validObject(input)) throw new RequestError(400, 'Проверьте настройки оплаты.');
    const current = settings();
    if (Object.hasOwn(input, 'seller')) {
      if (!validObject(input.seller)) throw new RequestError(400, 'Проверьте реквизиты продавца.');
      const seller = { ...current.seller, ...input.seller };
      const name = optionalText(seller.name, 'имя продавца', 200);
      const inn = optionalText(seller.inn, 'ИНН', 12);
      if (inn && !/^\d{10}(?:\d{2})?$/.test(inn)) throw new RequestError(400, 'ИНН должен состоять из 10 или 12 цифр.');
      if (!taxSystems.includes(seller.taxSystem) || !vats.includes(seller.vat)) {
        throw new RequestError(400, 'Выберите систему налогообложения и ставку НДС.');
      }
      current.seller = { name, inn, taxSystem: seller.taxSystem, vat: seller.vat };
    }
    if (Object.hasOwn(input, 'providers')) {
      if (!validObject(input.providers)) throw new RequestError(400, 'Проверьте список подключений.');
      for (const [id, values] of Object.entries(input.providers)) {
        if (!Object.hasOwn(providerAdapters, id) || !validObject(values)) throw new RequestError(400, 'Выберите тестовое подключение.');
        const entry = current.providers[id];
        const { adapter = entry.adapter, enabled = entry.enabled } = values;
        if (typeof enabled !== 'boolean' || !providerAdapters[id].includes(adapter)) {
          throw new RequestError(400, `Проверьте подключение «${providerNames[id]}».`);
        }
        if (Object.hasOwn(values, 'credential')) {
          const credential = optionalText(values.credential, 'тестовый реквизит', 240);
          entry.encryptedCredential = credential ? encryptCredential(id, credential) : null;
        }
        if (enabled !== entry.enabled || adapter !== entry.adapter || Object.hasOwn(values, 'credential')) {
          Object.assign(entry, { adapter, enabled, lastCheckedAt: null, status: enabled ? 'unchecked' : 'disabled', checkError: '' });
        }
      }
    }
    storeSettings.run(JSON.stringify(current));
    return state(null, plugins);
  }

  function check(input, now, plugins) {
    const provider = input?.provider;
    if (!Object.hasOwn(providerAdapters, provider)) throw new RequestError(400, 'Выберите тестовое подключение.');
    if (input.offline !== undefined && typeof input.offline !== 'boolean') throw new RequestError(400, 'Проверьте параметр связи.');
    const current = settings();
    const entry = current.providers[provider];
    if (!entry.enabled) throw new RequestError(409, `Сначала сохраните подключение «${providerNames[provider]}».`);
    let checkError = input.offline ? `Эмулятор «${providerNames[provider]}» недоступен. Восстановите связь и повторите проверку.` : '';
    if (!checkError) {
      try { assertCredentialReadable(provider, entry.encryptedCredential); }
      catch { checkError = 'Не удалось прочитать тестовый реквизит. Сохраните его ещё раз.'; }
    }
    Object.assign(entry, { lastCheckedAt: now, status: checkError ? 'error' : 'ready', checkError });
    storeSettings.run(JSON.stringify(current));
    return state(null, plugins);
  }

  function shift(input, now, plugins) {
    const current = shiftState();
    if (input?.action === 'open') {
      if (current.open) return state(null, plugins);
      if (!pluginActive(plugins, 'kkt') && !hasFiscalRecovery()) {
        throw new RequestError(409, 'Плагин «Касса и чеки» выключен.', 'DEMO_FISCAL_PLUGIN_DISABLED');
      }
      const config = settings();
      assertSeller(config.seller);
      if (config.providers.kkt.status !== 'ready') {
        throw new RequestError(409, 'Проверьте связь с эмулятором ККТ перед открытием смены.', 'DEMO_KKT_NOT_READY');
      }
      openShift.run(randomUUID(), now);
    } else if (input?.action === 'close') {
      if (!current.open) return state(null, plugins);
      const { reconciliation } = state(null, plugins);
      if (reconciliation.pendingOperations || reconciliation.pendingReceipts || reconciliation.ledgerMismatches) {
        throw new RequestError(409, 'Перед закрытием смены проверьте незавершённые операции и проведите сверку.', 'DEMO_SHIFT_PENDING');
      }
      closeShift.run(now, current.id);
    } else throw new RequestError(400, 'Выберите действие со сменой.');
    return state(null, plugins);
  }

  function response(operation, order) {
    const receipt = findReceipt.get(operation.id);
    return { operation: operationView(operation), receipt: receipt ? parse(receipt) : null, ...(order && { order }) };
  }

  function writeOperation(operation) {
    updateOperation.run(JSON.stringify(operation), operation.id);
  }

  function isManagedPayment(orderId, payment) {
    if (!payment?.requestId) return false;
    const row = findOperation.get(payment.requestId);
    if (!row) return false;
    const operation = parse(row);
    return operation.kind !== 'refund' && operation.orderId === orderId && operation.nativeLedgerId === payment.id;
  }

  function nativePayload(operation) {
    const { id, amount, method, originalPaymentId, reason, splitPart, splitFrom, expectedBalanceKopecks } = operation;
    return { requestId: id, amount, method,
      ...(originalPaymentId && { paymentId: originalPaymentId, reason }),
      ...(splitPart && { splitPart, expectedBalanceKopecks, ...(splitFrom && { splitFrom }) }) };
  }

  function preflight(operation, order, now) {
    if (operation.kind === 'refund') recordRefund(order, nativePayload(operation), now, null);
    else if (operation.amountKopecks > 0) recordPayment(order, nativePayload(operation), now, {
      afterDelivery: order.enterprise === 'service' && storedOrderStatus(order) === 'delivered',
    });
  }

  function prepareSettlement(order, amountKopecks) {
    if (storedOrderStatus(order) !== 'ready' || order.items?.some(({ approval }) => approval === 'pending')) {
      throw new RequestError(409, 'Завершите работы и согласуйте позиции перед итоговым расчётом.', 'DEMO_SETTLEMENT_NOT_READY');
    }
    const { hasPrepayment, prepaidKopecks, appliedAdvances } = advances(order.id, order);
    if (!hasPrepayment) throw new RequestError(409, 'В заказе нет подтверждённой предоплаты.', 'DEMO_PREPAYMENT_REQUIRED');
    if (pendingOrderReceipt.get(order.id)) {
      throw new RequestError(409, 'Сначала сформируйте ожидающие тестовые чеки по заказу.', 'DEMO_SETTLEMENT_RECEIPT_PENDING');
    }
    const totalKopecks = kopecks(order.total);
    if (prepaidKopecks > totalKopecks) {
      throw new RequestError(409, 'Предоплата больше суммы заказа. Оформите возврат разницы перед закрытием.', 'DEMO_SETTLEMENT_OVERPAID');
    }
    if (kopecks(order.paid) !== prepaidKopecks) {
      throw new RequestError(409, 'В заказе есть платежи вне предоплаты. Проверьте расчёты перед закрытием.', 'DEMO_SETTLEMENT_PAYMENT_CONFLICT');
    }
    if (amountKopecks !== totalKopecks - prepaidKopecks) {
      throw new RequestError(409, 'Сумма доплаты изменилась. Обновите заказ и повторите расчёт.', 'DEMO_SETTLEMENT_BALANCE_CHANGED');
    }
    return { totalKopecks, prepaidKopecks, appliedAdvances };
  }

  function makeReceipt(operation, now, { forceOffline = false } = {}) {
    if (!requiresReceipt(operation)) return null;
    const found = findReceipt.get(operation.id);
    const previous = found ? parse(found) : null;
    if (previous?.status === 'issued') return previous;
    const offline = forceOffline || settings().providers.kkt.status !== 'ready';
    const settlement = operation.kind === 'settlement' ? operation.settlement : null;
    const isAdvance = operation.kind === 'prepayment';
    const calculationMethodCode = settlement ? 4 : operation.advanceMethodCode ?? null;
    const amountKopecks = settlement?.totalKopecks ?? operation.amountKopecks;
    const items = settlement?.items ?? (isAdvance ? [{ name: `Предоплата по заказу № ${operation.orderNumber}`,
      quantity: 1, unitPriceKopecks: amountKopecks, amountKopecks, calculationMethodCode }] : undefined);
    const receipt = {
      id: previous?.id ?? randomUUID(),
      operationId: operation.id,
      orderId: operation.orderId,
      settlementId: previous?.settlementId ?? operation.orderId,
      purpose: operation.kind === 'refund' ? 'refund' : settlement ? 'final-settlement' : isAdvance ? 'prepayment' : 'settlement',
      kind: operation.kind,
      amount: amountKopecks / 100,
      amountKopecks,
      paymentKopecks: operation.amountKopecks,
      prepaidKopecks: settlement?.prepaidKopecks ?? 0,
      cashKopecks: operation.method === 'cash' ? operation.amountKopecks : 0,
      electronicKopecks: operation.method && operation.method !== 'cash' ? operation.amountKopecks : 0,
      ...(settlement && { appliedAdvances: settlement.appliedAdvances }),
      ...(calculationMethodCode && { calculationMethodCode }),
      ...(items && { items }),
      status: offline ? 'pending' : 'issued',
      providerId: offline ? null : `atol-demo-${operation.id}`,
      error: offline ? 'Расчёт подтверждён. Связь с ККТ недоступна, повторите формирование тестового чека.' : '',
      shiftId: operation.shiftId,
      seller: operation.seller,
      format: '1.2',
      calculationMode: settlement ? 'demo_final_settlement' : calculationMethodCode === 1 ? 'demo_prepayment_full'
        : calculationMethodCode === 2 ? 'demo_prepayment_partial' : 'demo_direct',
      createdAt: previous?.createdAt ?? now,
      issuedAt: offline ? null : now,
    };
    insertReceipt.run(operation.id, operation.orderId, JSON.stringify(receipt));
    return receipt;
  }

  function postOperation(operation, ctx, { forceOffline = false } = {}) {
    if (operation.kind === 'settlement') return postSettlement(operation, ctx, { forceOffline });
    operation.status = 'confirmed';
    operation.updatedAt = ctx.now;
    let order;
    if (!operation.nativeLedgerId) {
      db.exec('SAVEPOINT demo_tender_post');
      try {
        order = ctx.record(operation);
        const native = operation.kind === 'refund'
          ? order.refunds?.find(({ id }) => id === operation.id)
          : order.payments?.find(({ requestId }) => requestId === operation.id);
        if (!native) throw new Error('Unlinked demo payment in native ledger');
        db.exec('RELEASE demo_tender_post');
        operation.nativeLedgerId = native.id;
        operation.ledgerError = '';
        if (operation.kind === 'prepayment') operation.advanceMethodCode = operation.amountKopecks === kopecks(order.total) ? 1 : 2;
      } catch (error) {
        db.exec('ROLLBACK TO demo_tender_post; RELEASE demo_tender_post;');
        if (!(error instanceof RequestError)) throw error;
        operation.ledgerError = error.message;
      }
    }
    writeOperation(operation);
    if (operation.kind !== 'prepayment' || operation.nativeLedgerId) makeReceipt(operation, ctx.now, { forceOffline });
    return response(operation, order ?? (operation.nativeLedgerId ? ctx.getOrder(operation.orderId) : null));
  }

  function postSettlement(operation, ctx, options) {
    if (operation.orderClosedAt) return response(operation, ctx.getOrder(operation.orderId));
    operation.status = 'confirmed';
    operation.updatedAt = ctx.now;
    let order;
    db.exec('SAVEPOINT demo_tender_final');
    try {
      const current = ctx.getOrder(operation.orderId);
      const settlement = prepareSettlement(current, operation.amountKopecks);
      const paid = operation.amountKopecks > 0 ? ctx.record(operation) : current;
      const payment = paid.payments?.find(({ requestId }) => requestId === operation.id);
      if (operation.amountKopecks > 0 && !payment) throw new Error('Unlinked final demo payment in native ledger');
      const closed = ctx.closeOrder(operation.orderId);
      if (storedOrderStatus(closed) !== 'delivered' || kopecks(closed.paid) !== settlement.totalKopecks) {
        throw new RequestError(409, 'Заказ не закрыт. Проверьте сумму и состояние заказа.', 'DEMO_SETTLEMENT_CLOSE_FAILED');
      }
      const items = finalReceiptItems(closed);
      db.exec('RELEASE demo_tender_final');
      order = closed;
      operation.nativeLedgerId = payment?.id ?? null;
      operation.orderClosedAt = closed.deliveredAt ?? ctx.now;
      operation.ledgerError = '';
      operation.settlement = { ...settlement, items };
    } catch (error) {
      db.exec('ROLLBACK TO demo_tender_final; RELEASE demo_tender_final');
      if (!(error instanceof RequestError)) throw error;
      operation.ledgerError = error.message;
    }
    writeOperation(operation);
    if (order) makeReceipt(operation, ctx.now, options);
    return response(operation, order);
  }

  function create(input, ctx) {
    if (!validObject(input)) throw new RequestError(400, 'Проверьте тестовую операцию.');
    const orderId = requireText(input.orderId, 'заказ', 100);
    const requestId = requireDemoUuid(input.requestId, 'номер операции');
    const { kind = 'payment', method = null, fault = '', splitPart, splitFrom, expectedBalanceKopecks } = input;
    const amountKopecks = exactAmount(input.amount, kind === 'settlement');
    const needsMethod = amountKopecks > 0;
    if (!['payment', 'refund', 'prepayment', 'settlement'].includes(kind) || (needsMethod ? !methods.includes(method) : method !== null) ||
        (fault && (!faults.includes(fault) || ((!method || method === 'cash') && fault.startsWith('bank-'))))) {
      throw new RequestError(400, 'Выберите допустимый вид тестовой операции.');
    }
    const originalPaymentId = kind === 'refund' ? requireText(input.originalPaymentId, 'исходный платёж', 100) : null;
    const reason = kind === 'refund' ? optionalText(input.reason, 'причина возврата', 1000) || 'Демонстрационный возврат' : '';
    if (kind !== 'payment' && (splitPart || splitFrom || expectedBalanceKopecks != null)) {
      throw new RequestError(400, 'Смежный платёж доступен для обычной оплаты заказа.');
    }
    const fingerprint = JSON.stringify([orderId, kind, method, amountKopecks, fault, originalPaymentId, reason,
      splitPart ?? null, splitFrom ?? null, expectedBalanceKopecks ?? null]);
    const duplicate = findRequest.get(requestId);
    if (duplicate) {
      const saved = parse(duplicate);
      if (saved.fingerprint !== fingerprint) throw new RequestError(409, 'Номер уже относится к другой тестовой операции.', 'DEMO_PAYMENT_REQUEST_CONFLICT');
      return response(saved, saved.nativeLedgerId || saved.orderClosedAt ? ctx.getOrder(saved.orderId) : null);
    }
    if (kind === 'settlement') {
      const currentFinal = findFinal.get(orderId);
      if (currentFinal) {
        const saved = parse(currentFinal);
        return response(saved, saved.orderClosedAt ? ctx.getOrder(orderId) : null);
      }
    }
    if (ctx.recoveryOnly) throw new RequestError(409, 'Доступны только ранее созданные операции.', 'PAYMENT_ARCHIVE_ONLY');
    const config = settings();
    const currentShift = shiftState();
    if (orderPending.get(orderId)) {
      throw new RequestError(409, 'По заказу есть незавершённая операция. Сначала проверьте её статус.', 'DEMO_PAYMENT_PENDING');
    }
    const order = ctx.getOrder(orderId);
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== order.updatedAt) {
      throw new RequestError(409, 'Заказ изменился. Обновите данные и повторите оплату.', 'ORDER_VERSION_CHANGED');
    }
    let advanceMethodCode;
    let original;
    if (kind === 'refund') {
      original = orderOperations.all(orderId).map(parse).find((entry) => entry.kind !== 'refund' &&
        entry.status === 'confirmed' && entry.nativeLedgerId === originalPaymentId);
      if (!original || original.method !== method) {
        throw new RequestError(409, 'Возврат доступен для исходного платежа этого демофилиала.', 'DEMO_REFUND_ORIGINAL_REQUIRED');
      }
      if (advances(orderId, order).hasPrepayment && pendingOrderReceipt.get(orderId)) {
        throw new RequestError(409, 'Сначала сформируйте ожидающие тестовые чеки по заказу.', 'DEMO_SETTLEMENT_RECEIPT_PENDING');
      }
      advanceMethodCode = original.advanceMethodCode;
    } else if (kind === 'settlement') {
      prepareSettlement(order, amountKopecks);
    } else {
      const { hasPrepayment, prepaidKopecks } = advances(orderId, order);
      if (kind === 'payment' && hasPrepayment) {
        const final = order.enterprise === 'service' && storedOrderStatus(order) === 'delivered' ? findFinal.get(orderId) : null;
        const finalReceipt = final ? findReceipt.get(parse(final).id) : null;
        if (!finalReceipt || parse(finalReceipt).status !== 'issued' || pendingOrderReceipt.get(orderId)) {
          throw new RequestError(409, 'Примите доплату при итоговом расчёте или оформите ещё одну предоплату.', 'DEMO_SETTLEMENT_REQUIRED');
        }
      }
      if (kind === 'prepayment') {
        if (['delivered', 'cancelled'].includes(storedOrderStatus(order))) {
          throw new RequestError(409, 'Предоплату можно принять только по открытому заказу.', 'DEMO_PREPAYMENT_ORDER_CLOSED');
        }
        if (kopecks(order.paid) !== prepaidKopecks) {
          throw new RequestError(409, 'В заказе уже есть обычная оплата. Продолжите расчёт без предоплаты.', 'DEMO_PREPAYMENT_PAYMENT_CONFLICT');
        }
        advanceMethodCode = amountKopecks === kopecks(order.total) ? 1 : 2;
      }
    }
    const usesBank = method && method !== 'cash';
    const bankPlugin = usesBank ? providerPlugins[method] : null;
    if (usesBank && !original) {
      ctx.requirePlugin?.(bankPlugin);
      if (!pluginActive(ctx.plugins, method)) {
        throw new RequestError(409, `Подключение «${providerNames[method]}» выключено. Выберите другой способ оплаты.`, 'DEMO_PAYMENT_PLUGIN_DISABLED');
      }
      if (config.providers[method].status !== 'ready') {
        throw new RequestError(409, `Проверьте связь с эмулятором «${providerNames[method]}».`, 'DEMO_BANK_NOT_READY');
      }
    }
    const ownFiscal = pluginActive(ctx.plugins, 'kkt');
    if (kind === 'prepayment' && !ownFiscal) {
      throw new RequestError(409, 'Для новой предоплаты включите плагин «Касса и чеки».', 'DEMO_FISCAL_PLUGIN_DISABLED');
    }
    const receiptRequired = original ? requiresReceipt(original) : kind === 'settlement' || ownFiscal;
    if (receiptRequired) {
      if (!currentShift.open) throw new RequestError(409, 'Откройте демонстрационную кассовую смену.', 'DEMO_SHIFT_CLOSED');
      if (!original && kind !== 'settlement') {
        assertSeller(config.seller);
        if (bankPlugin !== providerPlugins.kkt) ctx.requirePlugin?.(providerPlugins.kkt);
      }
      if (method === 'cash' && config.providers.kkt.status !== 'ready') {
        throw new RequestError(409, 'Восстановите связь с эмулятором ККТ перед наличным расчётом.', 'DEMO_KKT_NOT_READY');
      }
    } else if (fault === 'kkt-offline') {
      throw new RequestError(409, 'Для этого расчёта касса выключена.', 'DEMO_FISCAL_PLUGIN_DISABLED');
    }
    const id = randomUUID();
    const operation = { id, requestId, fingerprint, orderId, orderNumber: order.number, kind, method,
      amount: amountKopecks / 100, amountKopecks, fault, originalPaymentId, reason, splitPart: splitPart ?? null,
      splitFrom: splitFrom ?? null, expectedBalanceKopecks: expectedBalanceKopecks ?? null, status: 'pending',
      ...(advanceMethodCode && { advanceMethodCode }),
      bankStatus: 'not_applicable', bankResult: null, bankId: null, bankError: '', nativeLedgerId: null, ledgerError: '',
      shiftId: receiptRequired ? currentShift.id : null, seller: receiptRequired ? original?.seller ?? config.seller : null, receiptRequired,
      createdAt: ctx.now, updatedAt: ctx.now };
    preflight(operation, order, ctx.now);
    if (usesBank) {
      operation.bankAdapter = original?.bankAdapter ?? /^(sber|alfa|upos)-demo-/.exec(original?.bankId ?? '')?.[1] ?? config.providers[method].adapter;
      operation.bankId = bankOperationId(operation, operation.bankAdapter);
      if (original?.bankId) operation.originalBankId = original.bankId;
      if (fault === 'bank-timeout') {
        operation.bankStatus = 'unknown';
        operation.bankResult = 'confirmed';
        operation.bankError = 'Ответ банка потерян. Проверьте статус этой операции перед повтором.';
      } else if (fault === 'bank-declined') {
        operation.bankStatus = operation.bankResult = 'declined';
        operation.status = 'failed';
        operation.bankError = 'Эмулятор банка отклонил операцию. Проверьте данные или выберите другой способ оплаты.';
      } else if (method === 'sbp' && kind !== 'refund') {
        operation.bankStatus = operation.bankResult = 'waiting';
        operation.qrPayload = `solve-demo://sbp/${id}?amount=${operation.amount.toFixed(2)}`;
      } else operation.bankStatus = operation.bankResult = 'confirmed';
    }
    insertOperation.run(id, requestId, orderId, JSON.stringify(operation));
    return operation.bankStatus === 'confirmed' || method === 'cash' || !method
      ? postOperation(operation, ctx, { forceOffline: fault === 'kkt-offline' }) : response(operation);
  }

  function advance(id, input, ctx) {
    const stored = findOperation.get(requireDemoUuid(id, 'номер операции'));
    if (!stored) throw new RequestError(404, 'Тестовая операция не найдена.');
    const operation = parse(stored);
    if (!['confirm', 'check', 'retryReceipt'].includes(input?.action)) throw new RequestError(400, 'Выберите действие с операцией.');
    const posted = operation.kind === 'settlement' ? operation.orderClosedAt : operation.nativeLedgerId;
    if (input.action === 'retryReceipt') {
      if (!requiresReceipt(operation)) throw new RequestError(409, 'Для этого расчёта чек не предусмотрен.', 'DEMO_RECEIPT_NOT_REQUIRED');
      if (operation.status !== 'confirmed' || (['prepayment', 'settlement'].includes(operation.kind) && !posted)) {
        throw new RequestError(409, 'Сначала проверьте статус расчёта.');
      }
      makeReceipt(operation, ctx.now);
      return response(operation, posted ? ctx.getOrder(operation.orderId) : null);
    }
    if (operation.status === 'failed') return response(operation);
    if (operation.status === 'confirmed') {
      return posted ? response(operation, ctx.getOrder(operation.orderId)) : postOperation(operation, ctx);
    }
    if (input.action === 'confirm') {
      if (operation.bankStatus !== 'waiting') {
        throw new RequestError(409, 'Результат операции уже неизвестен. Сначала запросите её статус.', 'DEMO_PAYMENT_CHECK_FIRST');
      }
      operation.bankResult = 'confirmed';
    }
    if (operation.bankResult === 'confirmed') {
      operation.bankStatus = 'confirmed';
      operation.bankError = '';
      return postOperation(operation, ctx, { forceOffline: operation.fault === 'kkt-offline' });
    }
    return response(operation);
  }

  return { state, saveSettings, check, shift, create, advance, getSettlement, paymentCapabilities, hasFiscalRecovery, hasHistory,
    providerSettings: () => settingsView(settings()).providers,
    isManagedPayment, hasPendingOrderOperation: (orderId) => Boolean(orderPending.get(orderId)) };
}
