import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request } from 'node:https';
import { Readable } from 'node:stream';
import { RequestError } from './orders.mjs';
import { vendorBytes } from './telephony-vendor-http.mjs';

const endpoint = 'https://pay.alfabank.ru/payment/rest';
const statusMethod = 'getOrderStatusExtended.do';
const qrMethod = 'sbp/c2b/qr/dynamic/get.do';
const returnUrl = 'https://solveerp.ru/';
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const trustedRoot = readFileSync(new URL('./certs/russian-trusted-root-ca.pem', import.meta.url));

function connectionError() {
  return new RequestError(502, 'Не удалось получить подтверждение от Альфа-Банка.', 'SBP_BANK_UNAVAILABLE');
}

function mismatchError() {
  return new RequestError(409, 'Данные операции у Альфа-Банка расходятся с заказом. Требуется проверка.', 'SBP_BANK_RESULT_MISMATCH');
}

function alfaHttps(url, { method, headers, body, signal }) {
  return new Promise((resolve, reject) => {
    const operation = request(url, {
      ca: trustedRoot,
      method,
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      signal,
    }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(connectionError());
        return;
      }
      const length = response.headers['content-length'];
      resolve(new Response(Readable.toWeb(response), {
        headers: length === undefined ? undefined : { 'Content-Length': length },
      }));
    });
    operation.once('error', reject);
    operation.end(body);
  });
}

function providerOrderNumber(id) {
  return id.replaceAll('-', '');
}

function providerOrderId(value) {
  if (typeof value !== 'string' || !uuid.test(value)) throw mismatchError();
  return value;
}

function equalInteger(value, expected) {
  return (typeof value === 'string' ? /^\d+$/.test(value) && Number(value) === expected : value === expected);
}

function statusOrderId(result, attempt) {
  const providerId = Array.isArray(result.attributes) && result.attributes.find((entry) => entry?.name === 'mdOrder')?.value;
  const bankId = providerOrderId(providerId);
  if (result.orderNumber !== providerOrderNumber(attempt.id) || !equalInteger(result.amount, attempt.amountKopecks) ||
      !['643', '810'].includes(String(result.currency ?? '810')) ||
      (attempt.bankPaymentId && attempt.bankPaymentId !== bankId)) throw mismatchError();
  return bankId;
}

function paymentUrl(result, attempt) {
  const url = typeof result.payload === 'string' && result.payload.length <= 2048 && !/[\s\\]/u.test(result.payload) && URL.parse(result.payload);
  if (result.qrStatus !== 'STARTED' || !url || url.origin !== 'https://qr.nspk.ru' || url.username || url.password || url.hash ||
      typeof result.qrId !== 'string' || !/^[A-Za-z\d_-]{12,128}$/.test(result.qrId) || url.pathname !== `/${result.qrId}` ||
      (url.searchParams.has('type') && url.searchParams.get('type') !== '02') ||
      (url.searchParams.has('cur') && url.searchParams.get('cur') !== 'RUB') ||
      url.searchParams.getAll('sum').some((value) => !equalInteger(value, attempt.amountKopecks))) {
    throw new RequestError(502, 'Альфа-Банк не вернул корректную платёжную ссылку СБП.', 'SBP_BANK_URL_INVALID');
  }
  return url.href;
}

export function alfaSbpProvider({ username, password }, fetcher = alfaHttps) {
  async function post(method, fields) {
    try {
      const response = await fetcher(`${endpoint}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ userName: username, password, ...fields }).toString(),
        redirect: 'error', signal: AbortSignal.timeout(6_000),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw connectionError();
      }
      const result = JSON.parse((await vendorBytes(response, 256 * 1024)).toString('utf8'));
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw connectionError();
      return result;
    } catch { throw connectionError(); }
  }

  async function check() {
    const result = await post(statusMethod, { orderNumber: providerOrderNumber(randomUUID()) });
    if (!equalInteger(result.errorCode, 6)) {
      throw new RequestError(422, 'Альфа-Банк не подтвердил доступ. Проверьте логин и пароль API интернет-эквайринга.', 'SBP_BANK_CHECK_FAILED');
    }
  }

  async function initialize(attempt, { now = Date.now() } = {}) {
    const lifetimeSeconds = Math.floor((Date.parse(attempt.expiresAt) - now) / 1000);
    if (lifetimeSeconds <= 0) return null;
    const result = await post('register.do', {
      orderNumber: providerOrderNumber(attempt.id), amount: attempt.amountKopecks, currency: '643', returnUrl,
      sessionTimeoutSecs: lifetimeSeconds, description: 'Оплата заказа через Solve',
    });
    if (result.errorCode != null && !equalInteger(result.errorCode, 0)) throw connectionError();
    return providerOrderId(result.orderId);
  }

  async function findPayment(attempt) {
    const result = await post(statusMethod, { orderNumber: providerOrderNumber(attempt.id) });
    if (equalInteger(result.errorCode, 6)) return null;
    if (result.errorCode != null && !equalInteger(result.errorCode, 0)) throw connectionError();
    return statusOrderId(result, attempt);
  }

  async function qr(attempt) {
    const result = await post(qrMethod, { mdOrder: attempt.bankPaymentId });
    if (result.errorCode != null && !equalInteger(result.errorCode, 0)) throw connectionError();
    return paymentUrl(result, attempt);
  }

  async function status(attempt) {
    const result = await post(statusMethod, { orderId: attempt.bankPaymentId });
    if (result.errorCode != null && !equalInteger(result.errorCode, 0)) throw connectionError();
    statusOrderId(result, attempt);
    const amounts = result.paymentAmountInfo;
    switch (String(result.orderStatus)) {
      case '0': case '5': return 'NEW';
      case '1': return 'AUTHORIZED';
      case '2':
        if (result.paymentWay !== 'SBP_C2B' || !equalInteger(result.actionCode, 0) || amounts?.paymentState !== 'DEPOSITED' ||
            !equalInteger(amounts.depositedAmount, attempt.amountKopecks) || !equalInteger(amounts.refundedAmount ?? 0, 0) ||
            result.chargeback === true) throw mismatchError();
        return 'CONFIRMED';
      case '3': return 'REVERSED';
      case '6':
        if (['-2007', '2007'].includes(String(result.actionCode))) return 'DEADLINE_EXPIRED';
        return 'REJECTED';
      default: throw mismatchError();
    }
  }

  return { check, initialize, findPayment, qr, status };
}
