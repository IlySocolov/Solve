import { RequestError } from './orders.mjs';
import { vendorBytes } from './telephony-vendor-http.mjs';

const endpoint = 'https://api.yookassa.ru/v3';
const paymentIdPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const operationMetadata = 'solve_operation_id';
const definitiveRejections = new Map([[400, 'invalid_request'], [401, 'invalid_credentials'], [403, 'forbidden']]);

function connectionError() {
  return new RequestError(502, 'Не удалось получить подтверждение от ЮKassa.', 'SBP_BANK_UNAVAILABLE');
}

function accountError() {
  return new RequestError(422, 'ЮKassa не подтвердила доступ. Проверьте идентификатор магазина и секретный ключ.', 'SBP_BANK_CHECK_FAILED');
}

function mismatch() {
  return new RequestError(409, 'Данные операции у ЮKassa расходятся с заказом. Требуется проверка.', 'SBP_BANK_RESULT_MISMATCH');
}

function rubles(amountKopecks) {
  return `${Math.trunc(amountKopecks / 100)}.${String(amountKopecks % 100).padStart(2, '0')}`;
}

function paymentUrl(confirmation) {
  const value = confirmation?.confirmation_url;
  const url = typeof value === 'string' && value.length <= 2048 && !/[\s\\]/u.test(value) && URL.parse(value);
  if (confirmation?.type !== 'redirect' || !url || url.origin !== 'https://yoomoney.ru' || url.username || url.password || url.hash ||
      !/^\/checkout\/payments\/sbp\/?$/.test(url.pathname)) {
    throw new RequestError(502, 'ЮKassa не вернула платёжную ссылку СБП.', 'SBP_BANK_URL_INVALID');
  }
  return url.href;
}

export function yookassaSbpProvider({ shopId, secretKey }, fetcher = globalThis.fetch) {
  const authorization = `Basic ${Buffer.from(`${shopId}:${secretKey}`, 'utf8').toString('base64')}`;

  async function request(path, { body, key } = {}) {
    try {
      const response = await fetcher(`${endpoint}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: authorization, ...(body && { 'Content-Type': 'application/json', 'Idempotence-Key': key }) },
        ...(body && { body: JSON.stringify(body) }),
        redirect: 'error', signal: AbortSignal.timeout(6_000),
      });
      const result = JSON.parse((await vendorBytes(response, 256 * 1024)).toString('utf8'));
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw connectionError();
      return { result, ok: response.ok, status: response.status };
    } catch {
      throw connectionError();
    }
  }

  function verifyPayment(result, attempt) {
    if (typeof result.id !== 'string' || !paymentIdPattern.test(result.id) ||
        (attempt.bankPaymentId && result.id !== attempt.bankPaymentId) || result.test !== false ||
        result.recipient?.account_id !== shopId || result.amount?.currency !== 'RUB' ||
        result.amount.value !== rubles(attempt.amountKopecks) || result.metadata?.[operationMetadata] !== attempt.id ||
        (result.payment_method && result.payment_method.type !== 'sbp')) throw mismatch();
    return result;
  }

  async function check() {
    const { result, ok, status } = await request('/payments?limit=1');
    if (status === 401 || status === 403 || (ok && (result.type !== 'list' || !Array.isArray(result.items)))) throw accountError();
    if (!ok) throw connectionError();
  }

  async function initialize(attempt) {
    const { result, ok, status } = await request('/payments', {
      key: attempt.id,
      body: {
        amount: { value: rubles(attempt.amountKopecks), currency: 'RUB' },
        payment_method_data: { type: 'sbp' },
        confirmation: { type: 'redirect', return_url: 'https://solveerp.ru/' },
        capture: true,
        description: 'Оплата заказа через Solve',
        metadata: { [operationMetadata]: attempt.id },
      },
    });
    if (!ok) {
      if (result.type === 'error' && definitiveRejections.get(status) === result.code) return null;
      throw connectionError();
    }
    return verifyPayment(result, attempt).id;
  }

  function findPayment(attempt, { now = Date.now() } = {}) {
    if (!(now < Date.parse(attempt.expiresAt))) return null;
    // Replaying the same body and key recovers the first result for the provider's 24-hour idempotence window.
    return initialize(attempt);
  }

  async function payment(attempt) {
    if (typeof attempt.bankPaymentId !== 'string' || !paymentIdPattern.test(attempt.bankPaymentId)) throw mismatch();
    const { result, ok } = await request(`/payments/${attempt.bankPaymentId}`);
    if (!ok) throw connectionError();
    return verifyPayment(result, attempt);
  }

  async function qr(attempt) {
    const result = await payment(attempt);
    if (result.status !== 'pending' || result.paid !== false) throw mismatch();
    return paymentUrl(result.confirmation);
  }

  async function status(attempt) {
    const result = await payment(attempt);
    if (result.status === 'succeeded' && result.paid === true && result.payment_method?.type === 'sbp') return 'CONFIRMED';
    if (result.status === 'pending' && result.paid === false) return 'NEW';
    if (result.status === 'canceled' && result.paid === false) {
      return result.cancellation_details?.reason === 'expired_on_confirmation' ? 'DEADLINE_EXPIRED' : 'CANCELED';
    }
    throw mismatch();
  }

  return { check, initialize, findPayment, qr, status };
}
