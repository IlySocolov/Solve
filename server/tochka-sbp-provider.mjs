import { RequestError } from './orders.mjs';
import { sbpBankFetch } from './sbp-bank-http.mjs';
import { vendorBytes } from './telephony-vendor-http.mjs';

const endpoint = 'https://enter.tochka.com/uapi/sbp/v1.0';
const bankIdentifier = /^[A-Za-z\d]{1,12}$/;
const qrIdentifier = /^[A-Za-z\d_-]{12,128}$/;
const attemptIdentifier = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const minute = 60_000;

function connectionError() {
  return new RequestError(502, 'Не удалось получить подтверждение от Точка Банка.', 'SBP_BANK_UNAVAILABLE');
}

function mismatchError() {
  return new RequestError(409, 'Данные операции у Точка Банка расходятся с заказом. Требуется проверка.', 'SBP_BANK_RESULT_MISMATCH');
}

function checkError() {
  return new RequestError(422, 'Точка Банк не подтвердил активную торговую точку и счёт для СБП.', 'SBP_BANK_CHECK_FAILED');
}

function purpose(attempt) {
  if (typeof attempt.id !== 'string' || !attemptIdentifier.test(attempt.id)) throw mismatchError();
  return `Оплата заказа через Solve (${attempt.id})`;
}

function qrId(value) {
  if (typeof value !== 'string' || !qrIdentifier.test(value)) throw mismatchError();
  return value;
}

function paymentUrl(value, id, amountKopecks) {
  const url = typeof value === 'string' && value.length <= 2048 && !/[\s\\]/u.test(value) && URL.parse(value);
  if (!url || url.origin !== 'https://qr.nspk.ru' || url.username || url.password || url.hash || url.pathname !== `/${id}`) {
    throw new RequestError(502, 'Точка Банк не вернул корректную платёжную ссылку СБП.', 'SBP_BANK_URL_INVALID');
  }
  for (const [field, expected] of [['type', '02'], ['sum', String(amountKopecks)], ['cur', 'RUB']]) {
    const values = url.searchParams.getAll(field);
    if (values.length > 1 || (values.length === 1 && values[0] !== expected)) {
      throw new RequestError(502, 'Точка Банк не вернул корректную платёжную ссылку СБП.', 'SBP_BANK_URL_INVALID');
    }
  }
  return url;
}

function paymentWithLink(id, payload, amountKopecks, { amountVerified }) {
  try {
    const url = paymentUrl(payload, id, amountKopecks);
    return amountVerified || (url.searchParams.has('type') && url.searchParams.has('sum'))
      ? { bankPaymentId: id, url: url.href } : id;
  } catch (error) {
    if (error.code !== 'SBP_BANK_URL_INVALID') throw error;
    // Keep the bank ID so the reconciler can still verify any payment.
    return id;
  }
}

function expiredAtBank(details, now) {
  const lifetime = /^\d{1,6}$/.test(String(details.ttl)) ? Number(details.ttl) : 0;
  const registeredAt = Date.parse(details.createdAt);
  return lifetime >= 1 && lifetime <= 129_600 && Number.isFinite(registeredAt) && now >= registeredAt + lifetime * minute;
}

export function tochkaSbpProvider({ merchantId, account, bic, accessToken }, fetcher = sbpBankFetch) {
  const accountId = `${account}/${bic}`;

  async function send(path, { data, includeMeta = false } = {}) {
    if (typeof merchantId !== 'string' || !bankIdentifier.test(merchantId) || typeof account !== 'string' ||
        !/^\d{20}$/.test(account) || typeof bic !== 'string' || !/^\d{9}$/.test(bic) ||
        typeof accessToken !== 'string' || !/^[A-Za-z\d._~+/-]+=*$/.test(accessToken)) {
      throw new RequestError(409, 'Проверьте реквизиты подключения СБП Точка Банка.', 'SBP_BANK_CONFIGURATION_UNREADABLE');
    }
    try {
      const options = { method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
        redirect: 'error', signal: AbortSignal.timeout(6_000) };
      if (data) {
        options.method = 'POST';
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify({ Data: data });
      }
      const response = await fetcher(`${endpoint}${path}`, options);
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw connectionError();
      }
      // Bank accounts with many QR codes can have larger lists than single-operation responses.
      const limit = path.startsWith('/qr-code/legal-entity/') ? 2 * 1024 * 1024 : 256 * 1024;
      const { Data: result, Meta: meta } = JSON.parse((await vendorBytes(response, limit)).toString('utf8'));
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw connectionError();
      return includeMeta ? { result, meta } : result;
    } catch { throw connectionError(); }
  }

  async function merchant() {
    const result = await send(`/merchant/${encodeURIComponent(merchantId)}`);
    if (result.merchantId !== merchantId || typeof result.legalId !== 'string' || !bankIdentifier.test(result.legalId)) {
      throw mismatchError();
    }
    return result;
  }

  async function check() {
    const point = await merchant();
    if (point.status !== 'Active') throw checkError();
    const { AccountList: accounts } = await send(`/account/${point.legalId}`);
    if (!Array.isArray(accounts) || !accounts.some((entry) => entry?.legalId === point.legalId &&
        entry.accountId === accountId && entry.status === 'Active')) throw checkError();
  }

  function verifyDetails(details, attempt, id) {
    if (details.qrcId !== id || details.qrcType !== '02' || details.amount !== attempt.amountKopecks ||
        details.accountId !== accountId || details.merchantId !== merchantId ||
        (details.currency !== undefined && details.currency !== 'RUB') ||
        (details.paymentPurpose !== undefined && details.paymentPurpose !== purpose(attempt))) throw mismatchError();
    return details;
  }

  async function qrDetails(attempt, id) {
    return verifyDetails(await send(`/qr-code/${id}`), attempt, id);
  }

  async function initialize(attempt, { now = Date.now() } = {}) {
    const ttl = Math.min(129_600, Math.floor((Date.parse(attempt.expiresAt) - now) / minute));
    if (!Number.isFinite(ttl) || ttl < 1) return null;
    if (!Number.isSafeInteger(attempt.amountKopecks) || attempt.amountKopecks < 1 ||
        attempt.amountKopecks > 100_000_000) throw mismatchError();
    const result = await send(`/qr-code/merchant/${encodeURIComponent(merchantId)}/${accountId}`, { data: {
      amount: attempt.amountKopecks, currency: 'RUB', paymentPurpose: purpose(attempt), qrcType: '02', ttl, sourceName: 'Solve',
    } });
    const id = qrId(result.qrcId);
    return paymentWithLink(id, result.payload, attempt.amountKopecks, { amountVerified: false });
  }

  async function findPayment(attempt) {
    const point = await merchant();
    const { result: { qrCodeList: codes }, meta } = await send(`/qr-code/legal-entity/${point.legalId}`, { includeMeta: true });
    if (!Array.isArray(codes) || (meta?.totalPages !== undefined && ![0, 1].includes(meta.totalPages))) throw connectionError();
    const marker = purpose(attempt);
    const candidates = codes.filter((code) => code?.paymentPurpose === marker);
    // The list does not guarantee visibility of a newly registered QR after an interrupted request.
    if (!candidates.length) throw connectionError();
    if (candidates.length !== 1) throw mismatchError();
    const found = candidates[0];
    const id = qrId(found.qrcId);
    if (found.legalId !== point.legalId) throw mismatchError();
    verifyDetails(found, attempt, id);
    return paymentWithLink(id, found.payload, attempt.amountKopecks, { amountVerified: true });
  }

  async function qr(attempt) {
    const id = qrId(attempt.bankPaymentId);
    const result = await qrDetails(attempt, id);
    return paymentUrl(result.payload, id, attempt.amountKopecks).href;
  }

  async function status(attempt, { now = Date.now() } = {}) {
    const id = qrId(attempt.bankPaymentId);
    const overdue = Date.parse(attempt.expiresAt) <= now;
    const { paymentList: payments } = await send(`/qr-codes/${id}/payment-status`);
    if (!Array.isArray(payments) || payments.length !== 1 || payments[0]?.qrcId !== id) throw mismatchError();
    const payment = payments[0];
    switch (payment.status) {
      case 'Received': case 'InProgress': return 'PAY_CHECKING';
      case 'NotStarted': case 'Rejected':
        return overdue && expiredAtBank(await qrDetails(attempt, id), now) ? 'DEADLINE_EXPIRED' : 'NEW';
      case 'Accepted':
        if (typeof payment.trxId !== 'string' || !/^[A-Za-z\d]{32}$/.test(payment.trxId)) throw mismatchError();
        await qrDetails(attempt, id);
        return 'CONFIRMED';
      default: throw mismatchError();
    }
  }

  return { check, initialize, findPayment, qr, status };
}
