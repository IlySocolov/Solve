import { createHash } from 'node:crypto';
import { RequestError } from './orders.mjs';
import { sbpBankFetch } from './sbp-bank-http.mjs';
import { vendorBytes } from './telephony-vendor-http.mjs';

const accessEndpoint = 'https://open.api.vtb.ru/passport/oauth2/token';
const gatewayEndpoint = 'https://gw.api.vtb.ru/openapi/smb/efcp/sbp-gateway/v1/qr';
const paymentOrigins = new Set(['https://qr.nspk.ru', 'https://nspk.ru', 'https://cbrpay.ru']);
const qrIdPattern = /^[A-Z0-9]{32}$/;
const requestIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const availableQrStates = new Set(['CREATED', 'NTST']);
const pendingStates = new Set(['InProgress', 'RCVD']);
const confirmedStates = new Set(['OK', 'ACWP']);
const canceledStates = new Set(['CANCELED', 'Canceled']);
const inactiveRefundStates = new Set([...canceledStates, 'RJCT']);
const tokenCaches = new WeakMap();

function bankUnavailable() {
  return new RequestError(502, 'Не удалось получить подтверждение от ВТБ.', 'SBP_BANK_UNAVAILABLE');
}

function checkFailed() {
  return new RequestError(422, 'ВТБ не подтвердил подключение СБП. Проверьте реквизиты и доступ к ресурсу ВТБ.',
    'SBP_BANK_CHECK_FAILED');
}

function resultMismatch() {
  return new RequestError(409, 'Данные операции ВТБ расходятся с заказом. Требуется проверка.',
    'SBP_BANK_RESULT_MISMATCH');
}

function paymentUrl(value, qrId, amountKopecks) {
  const url = typeof value === 'string' && value.length <= 255 && !/[\s\\]/u.test(value) && URL.parse(value);
  if (!url || !paymentOrigins.has(url.origin) || url.username || url.password || url.hash ||
      typeof qrId !== 'string' || !qrIdPattern.test(qrId) || url.pathname !== `/${qrId}`) {
    throw new RequestError(502, 'ВТБ не вернул платёжную ссылку СБП.', 'SBP_BANK_URL_INVALID');
  }
  for (const [parameter, expected] of [['sum', String(amountKopecks)], ['cur', 'RUB'], ['type', '02']]) {
    const values = url.searchParams.getAll(parameter);
    if (values.length > 1 || (values.length === 1 && values[0] !== expected)) throw resultMismatch();
  }
  return url.href;
}

function verifiedSbpPayment(result) {
  return (result.paymentServiceId === 'PS0000000001' || result.paymentService === 'FPS') &&
    (result.paymentServiceId == null || result.paymentServiceId === 'PS0000000001') &&
    (result.paymentService == null || result.paymentService === 'FPS') &&
    (result.refunds == null || (Array.isArray(result.refunds) &&
      result.refunds.every((refund) => inactiveRefundStates.has(refund?.state))));
}

export function vtbSbpProvider({ clientId, clientSecret, merchantId }, fetcher = sbpBankFetch) {
  if (typeof clientId !== 'string' || !/^[A-Za-z0-9._-]{1,110}(?:@ext\.vtb\.ru)?$/i.test(clientId) ||
      typeof clientSecret !== 'string' || !clientSecret.trim() || clientSecret.length > 512 || /[\u0000-\u001f\u007f]/u.test(clientSecret) ||
      (merchantId && (typeof merchantId !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(merchantId)))) {
    throw checkFailed();
  }
  if (!tokenCaches.has(fetcher)) tokenCaches.set(fetcher, new Map());
  const tokens = tokenCaches.get(fetcher);
  const tokenKey = createHash('sha256').update(JSON.stringify([clientId, clientSecret])).digest('hex');
  const gatewayHeaders = {
    'Content-Type': 'application/json',
    'X-IBM-Client-Id': clientId.toLowerCase().replace(/@ext\.vtb\.ru$/, ''),
    ...(merchantId ? { 'Merchant-Authorization': merchantId } : {}),
  };

  async function post(url, headers, body) {
    try {
      return await fetcher(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(6_000) });
    } catch {
      throw bankUnavailable();
    }
  }

  async function resultOf(response) {
    try {
      const result = JSON.parse((await vendorBytes(response, 256 * 1024)).toString('utf8'));
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw bankUnavailable();
      return result;
    } catch {
      throw bankUnavailable();
    }
  }

  async function acquireToken() {
    const response = await post(accessEndpoint, { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }).toString());
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if ([400, 401, 403].includes(response.status)) throw checkFailed();
      throw bankUnavailable();
    }
    const result = await resultOf(response);
    const lifetime = Number(result.expires_in);
    if (typeof result.access_token !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(result.access_token) ||
        typeof result.token_type !== 'string' || result.token_type.toLowerCase() !== 'bearer' ||
        !Number.isSafeInteger(lifetime) || lifetime < 1) throw bankUnavailable();
    return { token: result.access_token, validUntil: Date.now() + Math.min(lifetime - 5, 600) * 1_000 };
  }

  async function accessToken() {
    const previous = tokens.get(tokenKey);
    if (previous && (!previous.token || previous.validUntil > Date.now())) return previous;
    if (tokens.size >= 256) tokens.delete(tokens.keys().next().value);
    const pending = acquireToken();
    tokens.set(tokenKey, pending);
    try {
      const token = await pending;
      if (tokens.get(tokenKey) === pending) tokens.set(tokenKey, token);
      return token;
    } catch (error) {
      if (tokens.get(tokenKey) === pending) tokens.delete(tokenKey);
      throw error;
    }
  }

  async function bankRequest(method, request) {
    const body = JSON.stringify(request);
    const url = `${gatewayEndpoint}/${method}`;
    const token = await accessToken();
    const send = (access) => post(url, { ...gatewayHeaders, Authorization: `Bearer ${access.token}` }, body);
    let response = await send(token);
    if (response.status === 401) {
      await response.body?.cancel().catch(() => {});
      if (tokens.get(tokenKey) === token) tokens.delete(tokenKey);
      response = await send(await accessToken());
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) throw checkFailed();
      throw bankUnavailable();
    }
    return resultOf(response);
  }

  async function check() {
    // The paginated list checks access to the merchant resource without creating a payable QR.
    const result = await bankRequest('static/list', { page: 0, size: 1 });
    if (typeof result.legalId !== 'string' || !/^[A-Z0-9]{12}$/.test(result.legalId) ||
        typeof result.merchantId !== 'string' || !/^[A-Z0-9]{12}$/.test(result.merchantId) ||
        !Array.isArray(result.data)) throw checkFailed();
  }

  async function register(attempt, { now = Date.now(), recovering = false } = {}) {
    if (typeof attempt.id !== 'string' || !requestIdPattern.test(attempt.id) ||
        !Number.isSafeInteger(attempt.amountKopecks) || attempt.amountKopecks < 1 || attempt.amountKopecks > 100_000_000) {
      throw resultMismatch();
    }
    const expiresAt = Date.parse(attempt.expiresAt);
    if (!Number.isFinite(expiresAt)) throw resultMismatch();
    if (expiresAt <= now) {
      if (recovering) throw bankUnavailable();
      return null;
    }
    const result = await bankRequest('dynamics', {
      requestId: attempt.id,
      amount: attempt.amountKopecks / 100,
      currency: 'RUB',
      qrTtl: '20',
      purpose: 'Оплата заказа через Solve',
      qrUniverseCategory: 'UNI_ONE_TIME_USE',
    });
    if (result.code !== 'RQ00000' && result.code !== 'SBP00000') throw bankUnavailable();
    if (result.requestId != null && result.requestId !== attempt.id) throw resultMismatch();
    if (!recovering && !availableQrStates.has(result.data?.status)) throw bankUnavailable();
    const bankPaymentId = result.data?.qrcId;
    return { bankPaymentId, url: paymentUrl(result.data?.payload, bankPaymentId, attempt.amountKopecks) };
  }

  const initialize = (attempt, options) => register(attempt, options);
  const findPayment = (attempt, options) => register(attempt, { ...options, recovering: true });
  const qr = async (attempt) => paymentUrl(attempt.url, attempt.bankPaymentId, attempt.amountKopecks);

  async function status(attempt) {
    if (typeof attempt.bankPaymentId !== 'string' || !qrIdPattern.test(attempt.bankPaymentId)) throw resultMismatch();
    const result = await bankRequest('dynamics/info', { qrcId: attempt.bankPaymentId });
    if (result.qrcId !== attempt.bankPaymentId || result.requestId !== attempt.id ||
        result.amount !== attempt.amountKopecks / 100 || result.currency !== 'RUB' ||
        (result.type != null && result.type !== 'PAYMENT')) throw resultMismatch();
    if (availableQrStates.has(result.state)) return 'NEW';
    if (pendingStates.has(result.state)) return 'PAY_CHECKING';
    if (canceledStates.has(result.state)) return 'CANCELED';
    // A rejected UniQR transfer does not prove that the QR itself has been closed.
    if (!confirmedStates.has(result.state) || !verifiedSbpPayment(result) ||
        typeof result.transactionId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(result.transactionId)) throw resultMismatch();
    return 'CONFIRMED';
  }

  return { check, initialize, findPayment, qr, status };
}
