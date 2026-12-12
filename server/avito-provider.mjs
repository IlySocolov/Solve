import { RequestError } from './orders.mjs';

export const AVITO_CALLBACK_URL = 'https://solveerp.ru/api/integrations/avito/oauth/callback';
export const AVITO_SCOPES = Object.freeze(['user:read', 'messenger:read', 'messenger:write']);

const AVITO_AUTHORIZE_URL = 'https://avito.ru/oauth';
const AVITO_API_ORIGIN = 'https://api.avito.ru';
const TOKEN_PATH = '/token/';
const PROFILE_PATH = '/core/v1/accounts/self';
const WEBHOOK_PATH = '/messenger/v3/webhook';
const WEBHOOK_UNSUBSCRIBE_PATH = '/messenger/v1/webhook/unsubscribe';
const SOLVE_ORIGIN = new URL(AVITO_CALLBACK_URL).origin;
const MAX_RESPONSE_BYTES = 64 * 1024;
const avitoSubscriptionPreview = /^перейдите\s+на\s+подписку[\s\p{P}]+[\s\S]*?доступ\s+к\s+чатам/iu;
const MAX_MESSENGER_RESPONSE_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_TOKEN_LIFETIME_SECONDS = 366 * 24 * 60 * 60;
const avitoImageTypes = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const attachmentLabels = {
  image: 'Фотография', link: 'Ссылка', item: 'Объявление', location: 'Местоположение', call: 'Звонок',
  appCall: 'Звонок', deleted: 'Сообщение удалено', voice: 'Голосовое сообщение', system: 'Системное сообщение',
  file: 'Файл', video: 'Видео',
};

function printable(value) {
  return typeof value === 'string' && /^[!-~]{1,8192}$/.test(value);
}

function invalidResponse() {
  return new RequestError(502, 'Авито вернул неожиданный ответ.', 'AVITO_INVALID_RESPONSE');
}

async function responseJson(response, { allowArray = false, maxBytes = MAX_RESPONSE_BYTES } = {}) {
  if (!response.body) throw invalidResponse();
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) throw invalidResponse();
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || typeof value !== 'object' || (!allowArray && Array.isArray(value))) throw invalidResponse();
  return value;
}

function upstreamError(response, messenger) {
  if (response.status === 401) return new RequestError(502, 'Авито отклонил авторизацию.', 'AVITO_TOKEN_REJECTED');
  if (response.status === 429) {
    const error = new RequestError(502, 'Авито ограничил частоту запросов. Повторите позже.', 'AVITO_RATE_LIMITED');
    const retry = response.headers.get('Retry-After');
    const seconds = /^\d+$/.test(retry ?? '') ? Number(retry) : Math.ceil((Date.parse(retry) - Date.now()) / 1000);
    if (Number.isSafeInteger(seconds) && seconds > 0) error.retryAfter = Math.min(seconds, 3_600);
    return error;
  }
  if (messenger) {
    if (response.status === 402) return new RequestError(409, 'Проверьте подписку с доступом к Messenger API в Авито.', 'AVITO_SUBSCRIPTION_REQUIRED');
    if (response.status === 403) return new RequestError(502, 'Авито ограничил доступ к сообщениям. Проверьте права профиля и подписку.', 'AVITO_ACCESS_DENIED');
    if (response.status === 404) return new RequestError(404, 'Переписка не найдена в Авито.', 'AVITO_CHAT_NOT_FOUND');
    if (response.status === 400) return new RequestError(409, 'Авито отклонил действие с перепиской.', 'AVITO_BAD_REQUEST');
  }
  return new RequestError(502, 'Авито отклонил запрос.', 'AVITO_REQUEST_REJECTED');
}

function accountId(value) {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id) ? id : null;
}

function messengerId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_:@.~-]{1,160}$/.test(value) && value !== '.' && value !== '..' ? value : null;
}

function chatsPath(version, profileId) {
  const id = accountId(profileId);
  if (!id) throw new RequestError(400, 'Профиль Авито не указан.', 'AVITO_PROFILE_INVALID');
  return `/messenger/${version}/accounts/${id}/chats`;
}

function chatPath(version, profileId, chatId) {
  if (!messengerId(chatId)) throw new RequestError(400, 'Некорректный адрес переписки Авито.', 'AVITO_CHAT_INVALID');
  return `${chatsPath(version, profileId)}/${encodeURIComponent(chatId)}`;
}

function pagination({ limit = 50, offset = 0 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0 || offset > 1_000) {
    throw new RequestError(400, 'Проверьте параметры списка сообщений Авито.', 'AVITO_PAGINATION_INVALID');
  }
  return { limit, offset, query: new URLSearchParams({ limit: String(limit), offset: String(offset) }) };
}

function nextOffset(count, { limit, offset }) {
  return count >= limit && offset + count <= 1_000 ? offset + count : null;
}

function isoInstant(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 8_640_000_000_000
    ? new Date(value * 1000).toISOString() : null;
}

function messageText(value, fallback = '') {
  if (typeof value?.content?.text === 'string' && value.content.text.trim()) return value.content.text.slice(0, 4_000);
  return fallback || (Object.hasOwn(attachmentLabels, value?.type) ? attachmentLabels[value.type] : 'Сообщение Авито');
}

export function avitoNotificationText(value) {
  if (typeof value !== 'string') return '';
  const text = value.slice(0, 600).replace(/[\s\p{Cc}]+/gu, ' ').trim();
  return avitoSubscriptionPreview.test(text) ? '' : text.slice(0, 320);
}

function avitoImageUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('https://') || /[\s\\]/u.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.hash) return null;
  if (/^https:\/\/\d{2}\.img\.avito\.st$/u.test(url.origin)) {
    // Current Messenger renditions can be extensionless, signed WebP images on Avito's numbered CDN.
    return /^\/image\/1\/1\.[A-Za-z0-9_-]{1,180}\.[A-Za-z0-9_-]{43}$/u.test(url.pathname)
      ? { url: url.href, type: 'image/webp' } : null;
  }
  if (url.origin !== 'https://img.k.avito.ru') return null;
  const path = /^\/chat\/[1-9]\d{0,3}x[1-9]\d{0,3}\/[a-z\d][a-z\d_.-]{0,239}\.(jpe?g|png|webp|gif)$/i.exec(url.pathname);
  return path ? { url: url.href, type: avitoImageTypes[path[1].toLowerCase()] } : null;
}

function avitoPhoto(value, previewWidth) {
  const sizes = value?.type === 'image' ? value.content?.image?.sizes : null;
  if (!sizes || typeof sizes !== 'object' || Array.isArray(sizes)) return undefined;
  const renditions = [];
  for (const [size, raw] of Object.entries(sizes)) {
    const dimensions = /^([1-9]\d{0,3})x[1-9]\d{0,3}$/.exec(size);
    const image = dimensions && avitoImageUrl(raw);
    if (image) renditions.push({ ...image, width: Number(dimensions[1]) });
  }
  renditions.sort((left, right) => left.width - right.width);
  const full = renditions.at(-1);
  if (!full) return undefined;
  const preview = renditions.find(({ width }) => width >= previewWidth) ?? full;
  // Avito supplies image dimensions, but no file size.
  return { kind: 'photo', name: 'Фотография', type: full.type, size: 0, previewUrl: preview.url, streamUrl: full.url };
}

export function avitoNotificationAttachment(value) {
  const attachment = avitoPhoto(value, 140);
  if (!attachment) return undefined;
  const { kind, name, previewUrl } = attachment;
  return { kind, name, previewUrl };
}

function isOutgoing(value, profileId) {
  return value?.direction === 'out' || (value?.direction !== 'in' && accountId(value?.author_id) === accountId(profileId));
}

function readMessage(value, profileId, outgoingText) {
  const id = messengerId(value?.id);
  const createdAt = isoInstant(value?.created);
  if (!id || !createdAt) throw invalidResponse();
  const outgoing = outgoingText !== undefined || isOutgoing(value, profileId);
  // The V3 'read' timestamp is set by the other party. 'is_read' belongs to the requesting account.
  const readAt = outgoing && outgoingText === undefined && Number.isSafeInteger(value.read) && value.read >= value.created
    ? isoInstant(value.read) : null;
  const attachment = avitoPhoto(value, 640);
  const hasCaption = typeof value.content?.text === 'string' && value.content.text.trim();
  const text = attachment && !hasCaption ? '' : messageText(value, outgoingText);
  return { id, text, direction: outgoing ? 'outgoing' : 'incoming', createdAt,
    ...(outgoing && { deliveryStatus: readAt ? 'read' : 'sent' }), ...(readAt && { deliveryUpdatedAt: readAt }),
    ...(attachment && { attachment }) };
}

function publicProfileUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 512) return null;
  const url = URL.parse(raw, AVITO_AUTHORIZE_URL);
  if (!url || !['https://avito.ru', 'https://www.avito.ru'].includes(url.origin) || url.username || url.password ||
    !/^\/user\/[A-Za-z0-9_-]{1,120}\/profile\/?$/.test(url.pathname)) return null;
  return url.origin + url.pathname;
}

function readChat(value, profileId, unreadOnly) {
  const id = messengerId(value?.id);
  if (!id) throw invalidResponse();
  const users = Array.isArray(value.users) ? value.users : [];
  const candidates = new Map();
  const ownId = accountId(profileId);
  for (const user of users) {
    const userId = accountId(user?.public_user_profile?.user_id) ?? accountId(user?.id);
    if (userId && userId !== ownId) candidates.set(userId, user);
  }
  const [externalPeerId, peer] = candidates.size === 1 ? candidates.entries().next().value : [];
  const title = value.context?.value?.title;
  const notificationName = typeof peer?.name === 'string' ? peer.name.trim().slice(0, 120) : '';
  const name = notificationName || (typeof title === 'string' && title.trim()) || 'Чат Авито';
  const profileUrl = publicProfileUrl(peer?.public_user_profile?.url);
  const latest = value.last_message;
  const preview = latest ? messageText(latest).slice(0, 500) : '';
  const lastMessageAt = isoInstant(latest?.created);
  const incomingText = latest?.direction === 'in' && latest.type !== 'system' ? avitoNotificationText(preview) : '';
  const incomingId = incomingText ? messengerId(latest.id) : null;
  const incomingAttachment = incomingId ? avitoNotificationAttachment(latest) : undefined;
  const outgoingId = lastMessageAt && isOutgoing(latest, profileId) ? messengerId(latest.id) : null;
  const count = value.unread_count ?? value.unread;
  const unread = Number.isSafeInteger(count) && count > 0 ? count
    : Number(unreadOnly || count === true || (latest?.direction === 'in' && latest.is_read === false));
  return { id, name: name.slice(0, 200), preview,
    updatedAt: isoInstant(value.updated) ?? lastMessageAt ?? isoInstant(value.created), unread,
    ...(lastMessageAt && { lastMessageAt }), ...(notificationName && { notificationName }),
    ...(outgoingId && { lastMessageId: outgoingId, lastMessageDeliveryStatus: 'sent' }),
    ...(incomingId && { latestIncoming: {
      id: incomingId, createdAt: lastMessageAt, text: incomingText,
      ...(incomingAttachment && { attachment: incomingAttachment }),
    } }),
    ...(externalPeerId && { externalPeerId }), ...(profileUrl && { profileUrl }) };
}

function tokensFrom(value) {
  const { access_token: accessToken, refresh_token: refreshToken, expires_in: expiresIn, token_type: tokenType, scope } = value;
  if (!printable(accessToken) || !printable(refreshToken) || typeof tokenType !== 'string' || tokenType.toLowerCase() !== 'bearer' ||
      !Number.isSafeInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_TOKEN_LIFETIME_SECONDS ||
      (scope !== undefined && typeof scope !== 'string')) throw invalidResponse();
  if (scope !== undefined) {
    const granted = new Set(scope.split(/[\s,]+/));
    if (!AVITO_SCOPES.every((permission) => granted.has(permission))) {
      throw new RequestError(403, 'Подтвердите доступ к профилю и сообщениям Авито.', 'AVITO_SCOPE_REQUIRED');
    }
  }
  return { accessToken, refreshToken, expiresIn };
}

export function createAvitoProvider({ clientId, clientSecret, fetchImpl = globalThis.fetch } = {}) {
  const configured = printable(clientId) && printable(clientSecret);

  function requireConfiguration() {
    if (!configured) throw new RequestError(503, 'Подключение Авито пока недоступно.', 'AVITO_NOT_CONFIGURED');
  }

  async function request(path, { method = 'GET', accessToken, contentType, body, messenger = false, allowArray = false } = {}) {
    requireConfiguration();
    const headers = { Accept: 'application/json' };
    if (accessToken !== undefined || messenger) {
      if (!printable(accessToken)) throw invalidResponse();
      headers.Authorization = `Bearer ${accessToken}`;
    }
    if (contentType) headers['Content-Type'] = contentType;
    let response;
    try {
      response = await fetchImpl(new URL(path, AVITO_API_ORIGIN), {
        method, headers, body, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new RequestError(502, 'Не удалось связаться с Авито. Попробуйте позже.', 'AVITO_UNAVAILABLE');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw upstreamError(response, messenger);
    }
    try {
      return await responseJson(response, { allowArray, maxBytes: messenger ? MAX_MESSENGER_RESPONSE_BYTES : MAX_RESPONSE_BYTES });
    } catch {
      throw invalidResponse();
    }
  }

  async function token(parameters) {
    const body = new URLSearchParams({ ...parameters, client_id: clientId, client_secret: clientSecret });
    return tokensFrom(await request(TOKEN_PATH, { method: 'POST', contentType: 'application/x-www-form-urlencoded', body }));
  }

  function authorizationUrl(state) {
    requireConfiguration();
    if (!printable(state)) throw new RequestError(400, 'Не удалось начать подключение Авито.', 'AVITO_STATE_INVALID');
    const url = new URL(AVITO_AUTHORIZE_URL);
    // Avito reads the redirect URI from the application registration.
    url.search = new URLSearchParams({
      response_type: 'code', pro_users_flow: 'true', client_id: clientId, scope: AVITO_SCOPES.join(','), state,
    });
    return url.href;
  }

  function exchangeCode(code) {
    if (!printable(code)) throw new RequestError(400, 'Код авторизации Авито некорректен.', 'AVITO_CODE_INVALID');
    return token({ grant_type: 'authorization_code', code });
  }

  function refreshAccessToken(refreshToken) {
    if (!printable(refreshToken)) throw invalidResponse();
    return token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  async function getProfile(accessToken) {
    if (!printable(accessToken)) throw invalidResponse();
    const profile = await request(PROFILE_PATH, { accessToken });
    const id = accountId(profile.id);
    if (!id) throw invalidResponse();
    const displayName = avitoNotificationText(profile.name).slice(0, 160);
    return { accountId: id, ...(displayName && { displayName }) };
  }

  async function listChats(accessToken, profileId, options) {
    const page = pagination(options);
    const unreadOnly = options?.unreadOnly === true;
    if (unreadOnly) page.query.set('unread_only', 'true');
    page.query.set('chat_types', 'u2i,u2u,a2u');
    const result = await request(`${chatsPath('v2', profileId)}?${page.query}`, { accessToken, messenger: true });
    if (!Array.isArray(result.chats)) throw invalidResponse();
    return { chats: result.chats.map((chat) => readChat(chat, profileId, unreadOnly)), nextOffset: nextOffset(result.chats.length, page) };
  }

  async function getChat(accessToken, profileId, chatId) {
    const result = await request(chatPath('v2', profileId, chatId), { accessToken, messenger: true });
    const chat = readChat(result, profileId, false);
    if (chat.id !== chatId) throw invalidResponse();
    return chat;
  }

  async function getMessages(accessToken, profileId, chatId, options) {
    const page = pagination(options);
    const result = await request(`${chatPath('v3', profileId, chatId)}/messages/?${page.query}`, {
      accessToken, messenger: true, allowArray: true,
    });
    const messages = Array.isArray(result) ? result : result.messages;
    if (!Array.isArray(messages)) throw invalidResponse();
    return { messages: messages.map((message) => readMessage(message, profileId)), nextOffset: nextOffset(messages.length, page) };
  }

  async function sendText(accessToken, profileId, chatId, text) {
    if (typeof text !== 'string' || text.length > 2_000 || !text.trim() || Array.from(text).length > 1_000) {
      throw new RequestError(400, 'Введите сообщение Авито длиной до 1000 символов.', 'AVITO_TEXT_INVALID');
    }
    const result = await request(`${chatPath('v1', profileId, chatId)}/messages`, {
      method: 'POST', accessToken, contentType: 'application/json', messenger: true,
      body: JSON.stringify({ type: 'text', message: { text } }),
    });
    return readMessage(result, profileId, text);
  }

  async function markRead(accessToken, profileId, chatId) {
    const result = await request(`${chatPath('v1', profileId, chatId)}/read`, { method: 'POST', accessToken, messenger: true });
    if (result.ok !== true) throw invalidResponse();
    return { ok: true };
  }

  async function changeWebhook(path, accessToken, webhookUrl) {
    if (!printable(accessToken)) throw invalidResponse();
    const url = URL.parse(webhookUrl);
    if (!url || url.origin !== SOLVE_ORIGIN || url.username || url.password || url.hash) {
      throw new RequestError(500, 'Адрес входящих сообщений Авито недоступен.', 'AVITO_WEBHOOK_URL_INVALID');
    }
    const result = await request(path, {
      method: 'POST', accessToken, contentType: 'application/json', body: JSON.stringify({ url: url.href }),
    });
    if (result.ok !== true) throw invalidResponse();
  }

  return {
    configured, authorizationUrl, exchangeCode, refreshAccessToken, getProfile, listChats, getChat, getMessages, sendText, markRead,
    registerWebhook: (accessToken, webhookUrl) => changeWebhook(WEBHOOK_PATH, accessToken, webhookUrl),
    unsubscribeWebhook: (accessToken, webhookUrl) => changeWebhook(WEBHOOK_UNSUBSCRIBE_PATH, accessToken, webhookUrl),
  };
}
