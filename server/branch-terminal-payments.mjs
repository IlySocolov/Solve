import { randomUUID } from 'node:crypto';
import { RequestError } from './orders.mjs';

const currency = 'RUB';
const maxKopecks = 10_000_000_000;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const reference = /^[A-Za-z\d][A-Za-z\d._:/-]{0,119}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const safeText = /^[^\p{Cc}\p{Cf}]+$/u;
const inn = /^\d{10}(?:\d{2})?$/;
const activeOrder = "bank_status NOT IN ('approved', 'declined') OR (bank_status = 'approved' AND receipt_status <> 'issued')";
const basicReports = new Set(['awaiting_card', 'bank_unknown', 'declined', 'receipt_unknown', 'receipt_failed']);

function invalid(message = 'Проверьте параметры операции оплаты.') {
  return new RequestError(400, message, 'TERMINAL_PAYMENT_INVALID');
}

function conflictingResult() {
  return new RequestError(409, 'Результат не соответствует сохранённой операции.', 'TERMINAL_PAYMENT_RESULT_CONFLICT');
}

function conflictingRequest() {
  return new RequestError(409, 'Номер запроса уже относится к другой оплате.', 'TERMINAL_PAYMENT_REQUEST_CONFLICT');
}

function hasFields(value, required, optional = []) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
}

function text(value, limit) {
  return typeof value === 'string' && value === value.trim() && value.length <= limit && safeText.test(value);
}

function cents(value, minimum = 0) {
  return Number.isSafeInteger(value) && value >= minimum && value <= maxKopecks;
}

function toInstant(value) {
  const parsed = typeof value === 'string' && timestamp.test(value) ? Date.parse(value) : NaN;
  if (!Number.isFinite(parsed)) throw invalid('Проверьте дату операции.');
  return new Date(parsed).toISOString();
}

function normalizeSnapshot(snapshot, amountKopecks) {
  if (!hasFields(snapshot, ['kind', 'totalKopecks', 'seller', 'items']) || snapshot.kind !== 'sell' ||
      snapshot.totalKopecks !== amountKopecks || !hasFields(snapshot.seller, ['inn']) ||
      typeof snapshot.seller.inn !== 'string' || !inn.test(snapshot.seller.inn) ||
      !Array.isArray(snapshot.items) || !snapshot.items.length || snapshot.items.length > 200) {
    throw invalid('Проверьте данные для кассового чека.');
  }
  const ids = new Set();
  const items = snapshot.items.map((item) => {
    if (!hasFields(item, ['id', 'name', 'kind', 'quantity', 'unitPriceKopecks', 'amountKopecks', 'discountKopecks']) ||
        !text(item.id, 100) || ids.has(item.id) || !text(item.name, 240) || !['product', 'service'].includes(item.kind) ||
        !Number.isFinite(item.quantity) || item.quantity <= 0 ||
        !cents(item.unitPriceKopecks) || !cents(item.amountKopecks) || !cents(item.discountKopecks)) {
      throw invalid('Проверьте позиции кассового чека.');
    }
    ids.add(item.id);
    const { id, name, kind, quantity, unitPriceKopecks, amountKopecks, discountKopecks } = item;
    return { id, name, kind, quantity, unitPriceKopecks, amountKopecks, discountKopecks };
  });
  if (items.reduce((sum, item) => sum + item.amountKopecks, 0) !== amountKopecks) {
    throw invalid('Сумма позиций чека не совпадает с оплатой.');
  }
  return JSON.stringify({ kind: 'sell', totalKopecks: amountKopecks, seller: { inn: snapshot.seller.inn }, items });
}

function publicOperation(row) {
  if (!row) return null;
  const { id, requestId, orderId, amountKopecks, bankStatus, receiptStatus, createdAt, updatedAt,
    paymentId, bankReference, receipt } = row;
  return { id, requestId, orderId, amountKopecks, currency, bankStatus, receiptStatus, createdAt, updatedAt,
    paymentId, bankReference, receipt: receipt ? JSON.parse(receipt) : null };
}

function receiptProof(input) {
  if (!hasFields(input, ['type', 'amountKopecks', 'printed', 'sellerInn', 'fn', 'fd', 'fp', 'issuedAt'], ['url']) ||
      input.printed !== true || !cents(input.amountKopecks, 1) ||
      typeof input.sellerInn !== 'string' || !inn.test(input.sellerInn) ||
      typeof input.fn !== 'string' || !/^\d{16}$/.test(input.fn) ||
      typeof input.fd !== 'string' || !/^[1-9]\d{0,11}$/.test(input.fd) ||
      typeof input.fp !== 'string' || !/^\d{1,10}$/.test(input.fp)) {
    throw invalid('Касса должна подтвердить печать и вернуть фискальные реквизиты чека.');
  }
  const { amountKopecks, sellerInn, fn, fd, fp } = input;
  let url;
  if (Object.hasOwn(input, 'url')) {
    const parsed = text(input.url, 2048) && !/[\s\\]/u.test(input.url) && URL.parse(input.url);
    if (!parsed || parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password ||
        !/^https:\/\/[^/?#@]+(?:[/?#]|$)/i.test(input.url)) {
      throw invalid('Проверьте защищённую ссылку на кассовый чек.');
    }
    url = parsed.href;
  }
  return { amountKopecks, printed: true, sellerInn, fn, fd, fp, issuedAt: toInstant(input.issuedAt), ...(url && { url }) };
}

export function createBranchTerminalPayments(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS branch_terminal_payment_operations (
      id TEXT PRIMARY KEY, client_request_id TEXT NOT NULL UNIQUE,
      order_id TEXT NOT NULL, expected_updated_at TEXT NOT NULL,
      actor TEXT NOT NULL, amount_kopecks INTEGER NOT NULL CHECK (amount_kopecks > 0),
      receipt_snapshot TEXT NOT NULL,
      bank_status TEXT NOT NULL CHECK (bank_status IN ('queued', 'awaiting_card', 'unknown', 'declined', 'approved')),
      receipt_status TEXT NOT NULL CHECK (receipt_status IN ('not_started', 'pending', 'unknown', 'failed', 'issued')),
      bank_reference TEXT UNIQUE, payment_id TEXT UNIQUE,
      receipt TEXT, fiscal_storage TEXT, fiscal_document TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, dispatched_at TEXT,
      UNIQUE (fiscal_storage, fiscal_document)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS branch_terminal_payment_order
      ON branch_terminal_payment_operations (order_id, created_at DESC, id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS branch_terminal_one_active
      ON branch_terminal_payment_operations ((1)) WHERE ${activeOrder};
  `);
  const columns = `id, client_request_id AS requestId, order_id AS orderId, expected_updated_at AS expectedUpdatedAt,
    actor, amount_kopecks AS amountKopecks, receipt_snapshot AS snapshot, bank_status AS bankStatus,
    receipt_status AS receiptStatus, bank_reference AS bankReference, payment_id AS paymentId, receipt,
    created_at AS createdAt, updated_at AS updatedAt, dispatched_at AS dispatchedAt`;
  const find = db.prepare(`SELECT ${columns} FROM branch_terminal_payment_operations WHERE id = ?`);
  const request = db.prepare(`SELECT ${columns} FROM branch_terminal_payment_operations WHERE client_request_id = ?`);
  const byOrder = db.prepare(`SELECT ${columns} FROM branch_terminal_payment_operations WHERE order_id = ?
    ORDER BY created_at DESC, id DESC LIMIT 50`);
  const active = db.prepare(`SELECT ${columns} FROM branch_terminal_payment_operations WHERE ${activeOrder}`);
  const activeOrderId = db.prepare(`SELECT order_id AS id FROM branch_terminal_payment_operations WHERE ${activeOrder}`);
  const bankReference = db.prepare('SELECT id FROM branch_terminal_payment_operations WHERE bank_reference = ?');
  const paymentId = db.prepare('SELECT id FROM branch_terminal_payment_operations WHERE order_id = ? AND payment_id = ?');
  const recordedPayment = db.prepare('SELECT 1 FROM branch_terminal_payment_operations WHERE order_id = ? AND payment_id IS NOT NULL LIMIT 1');
  const paidOrder = db.prepare('SELECT 1 FROM branch_terminal_payment_operations WHERE order_id = ? AND payment_id IS NOT NULL LIMIT 1');
  const document = db.prepare('SELECT id FROM branch_terminal_payment_operations WHERE fiscal_storage = ? AND fiscal_document = ?');
  const insert = db.prepare(`INSERT INTO branch_terminal_payment_operations
    (id, client_request_id, order_id, expected_updated_at, actor, amount_kopecks, receipt_snapshot,
      bank_status, receipt_status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 'not_started', ?, ?)`);
  const markDispatched = db.prepare(`UPDATE branch_terminal_payment_operations SET dispatched_at = ?, updated_at = ?
    WHERE id = ? AND dispatched_at IS NULL`);
  const setBank = db.prepare('UPDATE branch_terminal_payment_operations SET bank_status = ?, updated_at = ? WHERE id = ?');
  const approve = db.prepare(`UPDATE branch_terminal_payment_operations
    SET bank_status = 'approved', bank_reference = ?, payment_id = ?, receipt_status = 'pending', updated_at = ? WHERE id = ?`);
  const setReceipt = db.prepare('UPDATE branch_terminal_payment_operations SET receipt_status = ?, updated_at = ? WHERE id = ?');
  const issue = db.prepare(`UPDATE branch_terminal_payment_operations
    SET receipt_status = 'issued', fiscal_storage = ?, fiscal_document = ?, receipt = ?, updated_at = ? WHERE id = ?`);

  function existingRequest(requestId) {
    return typeof requestId === 'string' && uuid.test(requestId) ? request.get(requestId.toLowerCase()) : null;
  }

  function resume(orderId, requestId, expectedUpdatedAt, amountKopecks) {
    const previous = existingRequest(requestId);
    if (!previous) return null;
    if (previous.orderId !== orderId || previous.expectedUpdatedAt !== expectedUpdatedAt ||
        previous.amountKopecks !== amountKopecks) throw conflictingRequest();
    return publicOperation(previous);
  }

  // The caller holds the workspace write transaction so terminal results and the native payment commit together.
  function start({ orderId, requestId, expectedUpdatedAt, actor, amountKopecks, receiptSnapshot, now }) {
    if (!text(orderId, 100) || typeof requestId !== 'string' || !uuid.test(requestId) ||
        !hasFields(actor, ['id', 'name']) || (actor.id !== null && !text(actor.id, 100)) || !text(actor.name, 160) ||
        !cents(amountKopecks, 1)) throw invalid();
    const operationRequest = requestId.toLowerCase();
    toInstant(expectedUpdatedAt);
    const orderVersion = expectedUpdatedAt;
    const snapshot = normalizeSnapshot(receiptSnapshot, amountKopecks);
    const previous = existingRequest(requestId);
    if (previous) {
      if (previous.orderId !== orderId || previous.expectedUpdatedAt !== orderVersion ||
          previous.amountKopecks !== amountKopecks || previous.snapshot !== snapshot) throw conflictingRequest();
      return publicOperation(previous);
    }
    const running = active.get();
    if (running?.orderId === orderId) {
      throw new RequestError(409, 'По заказу уже есть незавершённая оплата через терминал.', 'TERMINAL_PAYMENT_PENDING');
    }
    if (running) throw new RequestError(409, 'Терминал или касса заняты предыдущей оплатой.', 'TERMINAL_PAYMENT_BUSY');
    const id = randomUUID();
    const stamp = toInstant(now);
    insert.run(id, operationRequest, orderId, orderVersion, JSON.stringify(actor), amountKopecks, snapshot, stamp, stamp);
    return publicOperation(find.get(id));
  }

  function reportBank(row, input, recordPayment, stamp) {
    if (input.type === 'approved') {
      if (!hasFields(input, ['type', 'amountKopecks', 'bankReference']) ||
          !cents(input.amountKopecks, 1) || typeof input.bankReference !== 'string' ||
          !reference.test(input.bankReference) || /^\d{13,19}$/.test(input.bankReference)) {
        throw invalid('Проверьте подтверждение оплаты и ссылку на операцию банка.');
      }
      if (input.amountKopecks !== row.amountKopecks || row.bankStatus === 'declined') throw conflictingResult();
      if (row.bankStatus === 'approved') {
        if (row.bankReference !== input.bankReference) throw conflictingResult();
        return;
      }
      if (bankReference.get(input.bankReference)) throw conflictingResult();
      const owner = JSON.parse(row.actor);
      const ledgerId = recordPayment({ ...publicOperation(row), actor: owner, expectedUpdatedAt: row.expectedUpdatedAt,
        receiptSnapshot: JSON.parse(row.snapshot) }, input.bankReference);
      if (!text(ledgerId, 100)) throw new Error('Terminal approval did not return a native payment ID.');
      approve.run(input.bankReference, ledgerId, stamp, row.id);
      return;
    }
    if (row.bankStatus === 'approved') {
      if (input.type === 'declined') throw conflictingResult();
      return;
    }
    if (row.bankStatus === 'declined' || (row.bankStatus === 'unknown' && input.type === 'awaiting_card')) return;
    const next = input.type === 'bank_unknown' ? 'unknown' : input.type;
    if (next !== row.bankStatus) setBank.run(next, stamp, row.id);
  }

  function reportReceipt(row, input, stamp) {
    if (row.bankStatus !== 'approved' || !row.paymentId) throw conflictingResult();
    if (input.type !== 'receipt_issued') {
      const next = input.type === 'receipt_unknown' ? 'unknown' : 'failed';
      if (row.receiptStatus !== 'issued' && row.receiptStatus !== next &&
          (row.receiptStatus !== 'failed' || next !== 'unknown')) setReceipt.run(next, stamp, row.id);
      return;
    }
    const receipt = receiptProof(input);
    const documentJson = JSON.stringify(receipt);
    if (receipt.amountKopecks !== row.amountKopecks || receipt.sellerInn !== JSON.parse(row.snapshot).seller.inn) throw conflictingResult();
    if (row.receiptStatus === 'issued') {
      if (row.receipt !== documentJson) throw conflictingResult();
      return;
    }
    if (document.get(receipt.fn, receipt.fd)) throw conflictingResult();
    issue.run(receipt.fn, receipt.fd, documentJson, stamp, row.id);
  }

  function report(commandId, input, { recordPayment, now }) {
    if (typeof commandId !== 'string' || !uuid.test(commandId)) throw invalid();
    if (!hasFields(input, ['type'], ['amountKopecks', 'bankReference', 'printed', 'sellerInn', 'fn', 'fd', 'fp', 'issuedAt', 'url']) ||
        !(basicReports.has(input.type) || ['approved', 'receipt_issued'].includes(input.type)) ||
        (basicReports.has(input.type) && !hasFields(input, ['type']))) throw invalid();
    const row = find.get(commandId.toLowerCase());
    if (!row) throw new RequestError(404, 'Операция терминала не найдена.', 'TERMINAL_PAYMENT_NOT_FOUND');
    if (!row.dispatchedAt) throw new RequestError(409, 'Операция ещё не передана терминалу.', 'TERMINAL_PAYMENT_NOT_DISPATCHED');
    const stamp = toInstant(now);
    if (input.type.startsWith('receipt_')) reportReceipt(row, input, stamp);
    else reportBank(row, input, recordPayment, stamp);
    return publicOperation(find.get(row.id));
  }

  function nextCommand({ sellerInn, now }) {
    const row = active.get();
    if (!row) return null;
    const receipt = JSON.parse(row.snapshot);
    if (receipt.seller.inn !== sellerInn) return null;
    const stamp = toInstant(now);
    // A lost response must lead to reconciliation of this command, never another offer to execute it.
    const firstOffer = !row.dispatchedAt && markDispatched.run(stamp, stamp, row.id).changes === 1;
    return { id: row.id, kind: 'sale', currency, amountKopecks: row.amountKopecks, receipt,
      dispatch: firstOffer ? 'execute' : 'reconcile' };
  }

  return {
    start,
    resume,
    report,
    nextCommand,
    byRequest: (requestId) => publicOperation(existingRequest(requestId)),
    list: (orderId) => ({ operations: byOrder.all(orderId).map(publicOperation) }),
    pendingOrder: (orderId) => typeof orderId === 'string' && activeOrderId.get()?.id === orderId,
    pending: () => Boolean(activeOrderId.get()),
    hasPayment: (orderId) => Boolean(recordedPayment.get(orderId)),
    ownsPayment: (orderId, nativePaymentId) => Boolean(paymentId.get(orderId, nativePaymentId)),
    hasPayment: (orderId) => Boolean(paidOrder.get(orderId)),
  };
}
