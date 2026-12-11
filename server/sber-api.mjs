import https from 'node:https';

const SBER_LOGIN = 'https://sbi.sberbank.ru:9443';
const SBER_API = 'https://fintech.sberbank.ru:9443';
const AUTHORIZE_PATH = '/ic/sso/api/v2/oauth/authorize';
const TOKEN_PATH = '/ic/sso/api/v2/oauth/token';
const STATEMENT_PATH = '/fintech/api/v2/statement/transactions';
const STATEMENT_SCOPE = 'openid GET_STATEMENT_ACCOUNT';
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_RETRY_MS = 2_000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TRANSACTION_TIME_PATTERN = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d[.0-9Zz+:-]{0,16}$/i;
const TIME_ZONE_PATTERN = /(?:Z|[+-]\d{2}:\d{2})$/i;

export class SberApiError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = 'SberApiError';
    this.code = code;
    this.status = status;
  }
}

function invalidResponse() {
  return new SberApiError('SBER_INVALID_RESPONSE', 'Сбер API вернул ответ в неожиданном формате.');
}

function jsonResponse(body) {
  let value;
  try {
    value = JSON.parse(body);
  } catch {
    throw invalidResponse();
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidResponse();
  return value;
}

function requestHttps(url, { method, headers, body, pfx, passphrase, ca }) {
  return new Promise((resolve, reject) => {
    const request = https.request(url, {
      method,
      headers,
      pfx,
      passphrase,
      ca,
      agent: false,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }, (response) => {
      const chunks = [];
      let bytes = 0;
      response.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX_RESPONSE_BYTES) {
          response.destroy(invalidResponse());
          return;
        }
        chunks.push(chunk);
      });
      response.once('error', reject);
      response.once('end', () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    request.once('error', reject);
    request.end(body);
  });
}

function hasNetworkToken(value) {
  return typeof value === 'string' && /^[!-~]{1,16384}$/.test(value);
}

function isCalendarDate(value) {
  if (typeof value !== 'string' || !DAY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function statementTime(value) {
  const match = typeof value === 'string' && TRANSACTION_TIME_PATTERN.exec(value);
  if (!match || !isCalendarDate(match[1])) throw invalidResponse();
  // SOLVE reconciles this ruble account by Moscow banking date.
  const timestamp = new Date(TIME_ZONE_PATTERN.test(value) ? value : `${value}+03:00`);
  if (!Number.isFinite(timestamp.getTime())) throw invalidResponse();
  return timestamp.toISOString();
}

function rubleAmountInKopecks(value) {
  const parts = String(value).split('.');
  const [rubles, fraction = '00'] = parts;
  if (parts.length > 2 || !/^\d+$/.test(rubles) || !/^\d{1,2}$/.test(fraction)) throw invalidResponse();
  const kopecks = Number(rubles) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(kopecks)) throw invalidResponse();
  return kopecks;
}

function creditForAccount(transaction, accountNumber) {
  const transfer = transaction?.rurTransfer;
  if (transaction?.direction !== 'CREDIT' || transfer?.payeeAccount !== accountNumber) return null;
  if (!['RUB', 'RUR'].includes(transaction.amount?.currencyName)) return null;

  const amountKopecks = rubleAmountInKopecks(transaction.amount.amount);
  if (!amountKopecks) return null;
  const id = typeof transaction.operationId === 'string' ? transaction.operationId.trim() : '';
  if (!id || id.length > 150) throw invalidResponse();

  return {
    id,
    occurredAt: statementTime(transaction.operationDate),
    amountKopecks,
    payerInn: typeof transfer.payerInn === 'string' && /^\d{10}(?:\d\d)?$/.test(transfer.payerInn) ? transfer.payerInn : '',
    description: typeof transaction.paymentPurpose === 'string' ? transaction.paymentPurpose.trim().slice(0, 2000) : '',
  };
}

function nextStatementPage(links, url, page) {
  if (links === undefined) return null;
  if (!Array.isArray(links)) throw invalidResponse();
  const link = links.find((item) => item?.rel === 'next');
  if (!link) return null;
  const next = typeof link.href === 'string' && URL.parse(link.href, url);
  if (!next || next.origin !== url.origin || next.pathname !== url.pathname || next.username || next.password ||
      next.searchParams.get('accountNumber') !== url.searchParams.get('accountNumber') ||
      next.searchParams.get('statementDate') !== url.searchParams.get('statementDate') ||
      next.searchParams.get('page') !== String(page + 1)) {
    throw invalidResponse();
  }
  return page + 1;
}

function retryAfterMs(headers) {
  const retryAfter = headers?.['retry-after'];
  if (typeof retryAfter !== 'string') return DEFAULT_RETRY_MS;
  const delay = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
  return Number.isFinite(delay) ? Math.max(1000, delay) : DEFAULT_RETRY_MS;
}

export function createSberApi({ clientId, clientSecret, pfx, passphrase, ca, redirectUri }, { request = requestHttps } = {}) {
  const callback = typeof redirectUri === 'string' && URL.parse(redirectUri);
  if (!hasNetworkToken(clientId) || typeof clientSecret !== 'string' || !clientSecret || !Buffer.isBuffer(pfx) || !pfx.length ||
      !callback || callback.protocol !== 'https:' || callback.username || callback.password || callback.hash) {
    throw new SberApiError('SBER_CONFIG', 'Проверьте параметры сервиса и сертификат Сбер API.');
  }

  async function send(url, options) {
    try {
      return await request(url, { ...options, pfx, passphrase, ca });
    } catch (error) {
      if (error instanceof SberApiError) throw error;
      throw new SberApiError('SBER_TRANSPORT', 'Не удалось установить защищённое соединение со Сбер API.');
    }
  }

  function authorizeUrl({ state, challenge }) {
    if (typeof state !== 'string' || !/^[a-zA-Z0-9]{36,}$/.test(state) ||
        typeof challenge !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(challenge)) {
      throw new SberApiError('SBER_INVALID_OAUTH', 'Проверьте параметры авторизации Сбер API.');
    }
    const url = new URL(AUTHORIZE_PATH, SBER_LOGIN);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: STATEMENT_SCOPE,
      state,
      prompt: 'login',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }).toString();
    return url.href;
  }

  async function requestToken(parameters) {
    const body = new URLSearchParams({ ...parameters, client_id: clientId, client_secret: clientSecret }).toString();
    const response = await send(new URL(TOKEN_PATH, SBER_API), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      },
      body,
    });
    if (response.status !== 200) {
      let invalidGrant = false;
      try {
        invalidGrant = jsonResponse(response.body).error === 'invalid_grant';
      } catch {
        // The bank can send an HTML error page in place of its OAuth response.
      }
      throw new SberApiError(
        invalidGrant ? 'SBER_INVALID_GRANT' : 'SBER_TOKEN_REJECTED',
        'Сбер API отклонил запрос токена доступа.',
        response.status,
      );
    }
    const token = jsonResponse(response.body);
    if (!hasNetworkToken(token.access_token) || !hasNetworkToken(token.refresh_token) ||
        !Number.isSafeInteger(token.expires_in) || token.expires_in < 1) {
      throw invalidResponse();
    }
    return { accessToken: token.access_token, refreshToken: token.refresh_token, expiresIn: token.expires_in };
  }

  function exchangeCode({ code, verifier }) {
    if (!hasNetworkToken(code) || typeof verifier !== 'string' || !/^[a-zA-Z0-9._~-]{43,128}$/.test(verifier)) {
      throw new SberApiError('SBER_INVALID_OAUTH', 'Проверьте код авторизации Сбер API.');
    }
    return requestToken({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri });
  }

  function refresh(refreshToken) {
    if (!hasNetworkToken(refreshToken)) throw new SberApiError('SBER_INVALID_OAUTH', 'Требуется заново подключить Сбер API.');
    return requestToken({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  async function statementPage({ accessToken, accountNumber, date, page = 1 }) {
    if (!hasNetworkToken(accessToken) || typeof accountNumber !== 'string' || !/^\d{20}$/.test(accountNumber) ||
        !isCalendarDate(date) || !Number.isSafeInteger(page) || page < 1 || page >= Number.MAX_SAFE_INTEGER) {
      throw new SberApiError('SBER_INVALID_STATEMENT', 'Проверьте параметры запроса выписки Сбер API.');
    }
    const url = new URL(STATEMENT_PATH, SBER_API);
    url.search = new URLSearchParams({ accountNumber, statementDate: date, page: String(page) }).toString();
    const response = await send(url, {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: accessToken },
    });
    if (response.status === 202) {
      return { items: [], nextPage: null, pending: true, retryAfterMs: retryAfterMs(response.headers) };
    }
    if (response.status !== 200) {
      throw new SberApiError('SBER_STATEMENT_REJECTED', 'Сбер API отклонил запрос выписки.', response.status);
    }
    const statement = jsonResponse(response.body);
    const transactions = statement.transactions ?? [];
    if (!Array.isArray(transactions)) throw invalidResponse();
    return {
      items: transactions.map((item) => creditForAccount(item, accountNumber)).filter(Boolean),
      nextPage: nextStatementPage(statement._links, url, page),
      pending: false,
      retryAfterMs: null,
    };
  }

  return { authorizeUrl, exchangeCode, refresh, statementPage };
}
