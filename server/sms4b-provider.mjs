const API_ORIGIN = 'https://api.sms4b.ru';
const BALANCE_PATH = '/v1/balance';
const SENDERS_PATH = '/v1/sms/senders';
const SMS_PATH = '/v1/sms';
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_MESSAGE_LENGTH = 1_000;
const campaignIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const campaignStatuses = new Map([
  ['Создана, еще не отправлялась', 'queued'],
  ['Создана, отложенная, еще не отправлялась', 'scheduled'],
  ['В процессе', 'in_progress'],
  ['В процессе, с ошибками', 'in_progress_with_errors'],
  ['Приостановлена', 'paused'],
  ['Завершена', 'submitted'],
  ['Завершена, просроченная', 'expired'],
  ['Завершена, с ошибками', 'completed_with_errors'],
  ['Отменена', 'cancelled'],
]);

export class Sms4bError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = 'Sms4bError';
    this.status = status;
    this.code = code;
  }
}

function invalidResponse() {
  return new Sms4bError(502, 'SMS4B вернул неожиданный ответ.', 'SMS4B_INVALID_RESPONSE');
}

function uncertainSend() {
  return new Sms4bError(502, 'SMS4B не подтвердил приём SMS. Проверьте отправку в кабинете SMS4B перед повтором.',
    'SMS4B_SEND_UNCERTAIN');
}

function isCampaignId(value) {
  return typeof value === 'string' && campaignIdPattern.test(value);
}

function isSender(value) {
  return typeof value === 'string' && value === value.trim() && /^[^\p{Cc}]{1,64}$/u.test(value);
}

async function responseJson(response) {
  if (!response.body) throw invalidResponse();
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_RESPONSE_BYTES) throw invalidResponse();
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidResponse();
  return value;
}

export function createSms4bProvider({ token, sender, fetchImpl = globalThis.fetch } = {}) {
  const configured = typeof token === 'string' && /^[!-~]{1,8192}$/.test(token) && isSender(sender);

  async function request(path, { method = 'GET', body } = {}) {
    if (!configured) {
      throw new Sms4bError(503, 'Подключение SMS4B ещё не настроено.', 'SMS4B_NOT_CONFIGURED');
    }
    const sending = method === 'POST';
    const headers = { Accept: 'application/json', Authorization: token };
    if (sending) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetchImpl(new URL(path, API_ORIGIN), {
        method, headers, body, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      if (sending) throw uncertainSend();
      throw new Sms4bError(502, 'Не удалось связаться с SMS4B.', 'SMS4B_UNAVAILABLE');
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) {
        throw new Sms4bError(502, 'SMS4B отклонил токен доступа.', 'SMS4B_AUTH_REJECTED');
      }
      if (response.status === 429) {
        throw new Sms4bError(502, 'SMS4B ограничил число запросов. Попробуйте позже.', 'SMS4B_RATE_LIMITED');
      }
      if (sending && ![400, 409].includes(response.status)) throw uncertainSend();
      throw new Sms4bError(502, 'SMS4B отклонил запрос.', 'SMS4B_REQUEST_REJECTED');
    }
    try {
      return await responseJson(response);
    } catch {
      if (sending) throw uncertainSend();
      throw invalidResponse();
    }
  }

  async function checkConnection() {
    const { senders } = await request(SENDERS_PATH);
    if (!Array.isArray(senders) || !senders.every(isSender)) throw invalidResponse();
    return { registered: senders.includes(sender) };
  }

  async function getBalanceKopecks() {
    const { balance } = await request(BALANCE_PATH);
    const parts = typeof balance === 'string' && /^(-?)([0-9]{1,14})(?:\.([0-9]{1,2}))?$/.exec(balance);
    if (!parts || parts[0] !== balance) throw invalidResponse();
    const [, sign, rubles, fraction = ''] = parts;
    const kopecks = Number(rubles) * 100 + Number(fraction.padEnd(2, '0'));
    if (!Number.isSafeInteger(kopecks)) throw invalidResponse();
    return sign && kopecks ? -kopecks : kopecks;
  }

  async function sendSms({ phone, text } = {}) {
    if (typeof phone !== 'string' || !/^\+?[1-9]\d{7,14}$/.test(phone) ||
        typeof text !== 'string' || text.length > MAX_MESSAGE_LENGTH || !text.trim()) {
      throw new Sms4bError(400, 'Проверьте номер получателя и текст SMS.', 'SMS4B_INVALID_MESSAGE');
    }
    const { id } = await request(SMS_PATH, {
      method: 'POST', body: JSON.stringify({ sender, messages: [{ number: phone.replace(/^\+/, ''), text }] }),
    });
    if (!isCampaignId(id)) throw uncertainSend();
    return { id };
  }

  async function getStatus(id) {
    if (!isCampaignId(id)) throw new Sms4bError(400, 'Проверьте идентификатор SMS.', 'SMS4B_INVALID_CAMPAIGN');
    const result = await request(`${SMS_PATH}/${id}/status`);
    const status = campaignStatuses.get(result.status);
    const { totalMessages, inProcess, sent, unsent } = result;
    if (result.id !== id || !status || ![totalMessages, inProcess, sent, unsent].every(value => Number.isSafeInteger(value) && value >= 0)) {
      throw invalidResponse();
    }
    return { id, status, totalMessages, inProcess, sent, unsent };
  }

  return { configured, checkConnection, getBalanceKopecks, sendSms, getStatus };
}
