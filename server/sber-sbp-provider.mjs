import { randomUUID } from 'node:crypto';
import { RequestError } from './orders.mjs';
import { sbpBankFetch } from './sbp-bank-http.mjs';
import { vendorBytes } from './telephony-vendor-http.mjs';

const endpoint = 'https://ecommerce.sberbank.ru/ecomm/gw/partner/api/v1';
const statusMethod = 'getOrderStatusExtended.do';
const qrType = 'DYNAMIC_QR_SBP';
const scenario = 'C2B';
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const qrId = /^[A-Z\d]{32}$/;
const transactionId = /^[A-Za-z\d]{32}$/;

function unavailable() {
  return new RequestError(502, 'Не удалось получить подтверждение от Сбера.', 'SBP_BANK_UNAVAILABLE');
}

function mismatch() {
  return new RequestError(409, 'Данные операции у Сбера расходятся с заказом. Требуется проверка.', 'SBP_BANK_RESULT_MISMATCH');
}

function integer(value, expected) {
  return value === expected || value === String(expected);
}

function bankId(value) {
  if (typeof value !== 'string' || !uuid.test(value)) throw mismatch();
  return value.toLowerCase();
}

function attr(items, name) {
  if (!Array.isArray(items)) return undefined;
  const matches = items.filter((item) => item?.name === name);
  if (matches.length > 1) throw mismatch();
  return matches[0]?.value;
}

function isOrderMissing(result) {
  return integer(result.errorCode, 5) && typeof result.errorMessage === 'string' &&
    /^Заказ не найден[.!]?$/iu.test(result.errorMessage.trim());
}

function paymentUrl(params, amount, expectedQrId = params?.qrcId) {
  const value = params?.sbpPayload;
  const url = typeof value === 'string' && value.length <= 2048 && !/[\s\\]/u.test(value) && URL.parse(value);
  const exact = (key, required) => {
    const values = url.searchParams.getAll(key);
    return values.length === 1 && values[0] === required;
  };
  if (!url || url.origin !== 'https://qr.nspk.ru' || url.username || url.password || url.hash ||
      typeof expectedQrId !== 'string' || !qrId.test(expectedQrId) ||
      (params?.qrcId != null && params.qrcId !== expectedQrId) || url.pathname !== `/${expectedQrId}` ||
      !exact('type', '02') || !exact('cur', 'RUB') || !exact('sum', String(amount))) {
    throw new RequestError(502, 'Сбер не вернул корректную платёжную ссылку СБП.', 'SBP_BANK_URL_INVALID');
  }
  return url.href;
}

function verifyOrder(result, attempt) {
  const id = bankId(attr(result.attributes, 'mdOrder'));
  const type = attr(result.merchantOrderParams, 'qrType');
  const mode = attr(result.merchantOrderParams, 'sbp.scenario');
  if (result.orderNumber !== attempt.id || !integer(result.amount, attempt.amountKopecks) ||
      !integer(result.currency, 643) || (attempt.bankPaymentId && bankId(attempt.bankPaymentId) !== id) ||
      (type != null && type !== qrType) || (mode != null && mode !== scenario)) throw mismatch();
  return id;
}

function verifyDeposit(result, attempt) {
  const deposited = result.paymentAmountInfo;
  const qrcId = attr(result.attributes, 'qrcId');
  const paymentTransaction = attr(result.transactionAttributes, 'extTransactionId');
  if (!integer(result.actionCode, 0) || deposited?.paymentState !== 'DEPOSITED' ||
      !integer(deposited.depositedAmount, attempt.amountKopecks) || !integer(deposited.refundedAmount, 0) ||
      attr(result.merchantOrderParams, 'qrType') !== qrType || attr(result.merchantOrderParams, 'sbp.scenario') !== scenario ||
      typeof paymentTransaction !== 'string' || !transactionId.test(paymentTransaction) ||
      typeof qrcId !== 'string' || !qrId.test(qrcId) ||
      (result.paymentWay != null && !['SBERPAY_SBP_C2B_DYN', 'SBP_C2B', 'SBP'].includes(result.paymentWay)) ||
      result.chargeback === true) throw mismatch();
  if (attempt.url) {
    try { paymentUrl({ sbpPayload: attempt.url }, attempt.amountKopecks, qrcId); }
    catch { throw mismatch(); }
  }
}

export function sberSbpProvider({ username, password }, fetcher = sbpBankFetch) {
  async function post(method, fields) {
    try {
      const response = await fetcher(`${endpoint}/${method}`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: username, password, language: 'ru', ...fields }),
        redirect: 'error',
        signal: AbortSignal.timeout(6_000),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw unavailable();
      }
      const result = JSON.parse((await vendorBytes(response, 256 * 1024)).toString('utf8'));
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw unavailable();
      return result;
    } catch { throw unavailable(); }
  }

  async function check() {
    // Error 5 also denotes rejected credentials. Only the documented order-not-found response proves this read.
    const result = await post(statusMethod, { orderNumber: randomUUID() });
    if (!isOrderMissing(result)) {
      throw new RequestError(422, 'Сбер не подтвердил доступ. Проверьте логин и пароль API интернет-эквайринга.',
        'SBP_BANK_CHECK_FAILED');
    }
  }

  async function initialize(attempt, { now = Date.now() } = {}) {
    const seconds = Math.floor((Date.parse(attempt.expiresAt) - now) / 1000);
    if (!Number.isSafeInteger(seconds) || seconds <= 0) return null;
    const result = await post('register.do', {
      orderNumber: attempt.id,
      amount: attempt.amountKopecks,
      currency: '643',
      description: 'Оплата заказа через Solve',
      returnUrl: 'https://solveerp.ru/',
      sessionTimeoutSecs: seconds,
      jsonParams: { qrType, 'sbp.scenario': scenario },
    });
    if (!integer(result.errorCode, 0)) throw unavailable();
    return { bankPaymentId: bankId(result.orderId), url: paymentUrl(result.externalParams, attempt.amountKopecks) };
  }

  async function findPayment(attempt) {
    const result = await post(statusMethod, { orderNumber: attempt.id });
    if (isOrderMissing(result)) return null;
    if (!integer(result.errorCode, 0)) throw unavailable();
    const bankPaymentId = verifyOrder(result, attempt);
    if (result.externalParams?.sbpPayload != null) {
      const qrcId = attr(result.attributes, 'qrcId') ?? result.externalParams.qrcId;
      return { bankPaymentId, url: paymentUrl(result.externalParams, attempt.amountKopecks, qrcId) };
    }
    return bankPaymentId;
  }

  async function readPayment(attempt) {
    const result = await post(statusMethod, { orderId: bankId(attempt.bankPaymentId) });
    if (!integer(result.errorCode, 0)) throw unavailable();
    verifyOrder(result, attempt);
    return result;
  }

  async function qr(attempt) {
    const result = await readPayment(attempt);
    // The full signed bank payload cannot be reconstructed from qrcId alone.
    const qrcId = attr(result.attributes, 'qrcId') ?? result.externalParams?.qrcId;
    return paymentUrl(result.externalParams, attempt.amountKopecks, qrcId);
  }

  async function status(attempt) {
    const result = await readPayment(attempt);
    if (integer(result.orderStatus, 2)) {
      verifyDeposit(result, attempt);
      return 'CONFIRMED';
    }
    if (integer(result.orderStatus, 0) || integer(result.orderStatus, 5)) return 'NEW';
    if (integer(result.orderStatus, 1)) return 'AUTHORIZED';
    if (integer(result.orderStatus, 3)) return 'REVERSED';
    if (integer(result.orderStatus, 6)) {
      // Earlier authorization failures can leave the same payment form usable until the bank's own deadline.
      return integer(result.actionCode, -2007) ? 'DEADLINE_EXPIRED' : 'AUTH_FAIL_RETRYABLE';
    }
    throw mismatch();
  }

  return { check, initialize, findPayment, qr, status };
}
