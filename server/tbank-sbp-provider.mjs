import { createHash } from 'node:crypto';
import { RequestError } from './orders.mjs';
import { vendorBytes } from './telephony-vendor-http.mjs';

const endpoint = 'https://securepay.tinkoff.ru/v2';
const notFoundCodes = new Set(['63', '335', '914']);
const initRejectionCodes = new Set(['2', '12', '17', '204', '247', '251', '648', '1003']);

function connectionError() {
  return new RequestError(502, 'Не удалось получить подтверждение от Т-Банка.', 'SBP_BANK_UNAVAILABLE');
}

function requireBankResult(result) {
  if (result.Success !== true || String(result.ErrorCode) !== '0') throw connectionError();
  return result;
}

function paymentId(value) {
  if (Number.isSafeInteger(value)) value = String(value);
  if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)) throw connectionError();
  return value;
}

export function tbankSbpToken(fields, password) {
  const values = { ...fields, Password: password };
  const input = Object.keys(values).sort().filter((key) => {
    return ['string', 'number', 'boolean'].includes(typeof values[key]);
  }).map((key) => values[key]).join('');
  return createHash('sha256').update(input).digest('hex');
}

function samePayment(result, expected, terminalKey, { includesAmount = true } = {}) {
  if (result.TerminalKey !== terminalKey || result.OrderId !== expected.id ||
      (includesAmount && result.Amount !== expected.amountKopecks) ||
      (expected.bankPaymentId && paymentId(result.PaymentId) !== expected.bankPaymentId)) {
    throw new RequestError(409, 'Данные операции у банка расходятся с заказом. Требуется проверка.', 'SBP_BANK_RESULT_MISMATCH');
  }
}

function paymentUrl(value) {
  const url = typeof value === 'string' && value.length <= 2048 && !/[\s\\]/u.test(value) && URL.parse(value);
  if (!url || url.origin !== 'https://qr.nspk.ru' || url.username || url.password || url.hash ||
      !/^\/[A-Za-z\d_-]{12,128}$/.test(url.pathname)) {
    throw new RequestError(502, 'Банк не вернул платёжную ссылку СБП.', 'SBP_BANK_URL_INVALID');
  }
  return url.href;
}

export function tbankSbpProvider({ terminalKey, password }, fetcher = globalThis.fetch) {
  async function post(method, fields) {
    const body = { TerminalKey: terminalKey, ...fields };
    body.Token = tbankSbpToken(body, password);
    try {
      const response = await fetcher(`${endpoint}/${method}`, {
        method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(6_000),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw connectionError();
      }
      const result = JSON.parse((await vendorBytes(response, 256 * 1024)).toString('utf8'));
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw connectionError();
      return result;
    } catch {
      throw connectionError();
    }
  }

  async function check() {
    const result = await post('GetQrBankList', { ScenarioType: 'qr', Device: { Type: 'desktop' }, PaymentMethod: 'SBP' });
    if (result.Success !== true || String(result.ErrorCode) !== '0' || !Array.isArray(result.BankList) || !result.BankList.length) {
      throw new RequestError(422, 'Т-Банк не подтвердил подключение СБП. Проверьте реквизиты терминала и доступ к СБП.', 'SBP_BANK_CHECK_FAILED');
    }
  }

  async function initialize(attempt) {
    const date = attempt.expiresAt.replace(/\.\d{3}Z$/, '+00:00');
    const result = await post('Init', { OrderId: attempt.id, Amount: attempt.amountKopecks,
      PayType: 'O', RedirectDueDate: date, Description: 'Оплата заказа через Solve' });
    if (result.Success === false && !result.PaymentId && initRejectionCodes.has(String(result.ErrorCode))) return null;
    requireBankResult(result);
    samePayment(result, attempt, terminalKey);
    return paymentId(result.PaymentId);
  }

  async function findPayment(attempt) {
    const result = await post('CheckOrder', { OrderId: attempt.id });
    if (result.Success === false && notFoundCodes.has(String(result.ErrorCode))) return null;
    requireBankResult(result);
    samePayment(result, attempt, terminalKey, { includesAmount: false });
    if (!Array.isArray(result.Payments) || result.Payments.length > 1) {
      throw new RequestError(409, 'Банк вернул неоднозначные данные об операции. Требуется проверка.', 'SBP_BANK_RESULT_MISMATCH');
    }
    return result.Payments.length ? paymentId(result.Payments[0].PaymentId) : null;
  }

  async function qr(attempt) {
    const result = requireBankResult(await post('GetQr', { PaymentId: attempt.bankPaymentId, PaymentMethod: 'SBP', DataType: 'PAYLOAD' }));
    samePayment(result, attempt, terminalKey, { includesAmount: false });
    return paymentUrl(result.Data);
  }

  async function status(attempt) {
    const result = requireBankResult(await post('GetState', { PaymentId: attempt.bankPaymentId }));
    samePayment(result, attempt, terminalKey);
    if (typeof result.Status !== 'string' || !/^[A-Z_]{1,40}$/.test(result.Status)) throw connectionError();
    const source = Array.isArray(result.Params) ? result.Params.find((param) => param?.Key === 'Source')?.Value : undefined;
    if (result.Status === 'CONFIRMED' && typeof source === 'string' && source.toLowerCase() === 'cards') {
      throw new RequestError(409, 'Банк подтвердил оплату другим способом. Требуется проверка.', 'SBP_BANK_RESULT_MISMATCH');
    }
    return result.Status;
  }

  return { check, initialize, findPayment, qr, status };
}
