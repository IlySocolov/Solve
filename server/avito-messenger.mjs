import { createHash } from 'node:crypto';
import { RequestError, requireText } from './orders.mjs';
import { avitoNotificationAttachment, avitoNotificationText } from './avito-provider.mjs';

const avitoChat = /^avito:([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}):([A-Za-z0-9_.:@~-]{1,156})$/;
const chatIdPattern = /^[A-Za-z0-9_.:@~-]{1,156}$/;
const sendIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const prefix = 'avito:';
const accountName = (profile) => profile.displayName || `Профиль Avito ${profile.profileId}`;
const receiptCheckInterval = 2_500;
const receiptRetryInterval = 30_000;
const receiptQueueLifetime = 30_000;
const receiptConcurrency = 2;
const receiptQueueLimit = 600;
const receiptCacheLimit = 2000;
const receiptAccessBackoff = 5 * 60_000;
const receiptAccessErrors = new Set([
  'AVITO_ACCESS_DENIED', 'AVITO_SUBSCRIPTION_REQUIRED', 'AVITO_RECONNECT', 'AVITO_TOKEN_REJECTED',
]);

function missing() {
  throw new RequestError(404, 'Переписка Avito недоступна.', 'AVITO_CHAT_NOT_FOUND');
}

function inboxError(error) {
  if (['AVITO_ACCESS_DENIED', 'AVITO_SUBSCRIPTION_REQUIRED'].includes(error?.code)) {
    return 'Avito не дал доступ к перепискам. Проверьте права профиля и доступ к API Мессенджера.';
  }
  if (['AVITO_TOKEN_REJECTED', 'AVITO_RECONNECT'].includes(error?.code)) {
    return 'В настройках филиала нужно переподключить Avito.';
  }
  if (error?.code === 'AVITO_RATE_LIMITED') return 'Avito временно ограничил запросы. Переписки обновятся автоматически.';
  return 'Не удалось обновить переписки Avito. Попробуем ещё раз автоматически.';
}

function incomingNotice(chat, event) {
  const incoming = chat.latestIncoming;
  const eventNotice = event ? { notificationKey: event.id, ...(event.text && { notificationPreview: event.text }),
    ...(event.attachment && { notificationAttachment: event.attachment }) } : {};
  if (!incoming) return eventNotice;
  const notificationKey = createHash('sha256').update(chat.id + '\n' + incoming.id).digest('hex');
  if (event && event.id !== notificationKey &&
      !(incoming.createdAt && Number.isSafeInteger(event.created) && Date.parse(incoming.createdAt) > event.created * 1000)) {
    return eventNotice;
  }
  const attachment = incoming.attachment ?? (event?.id === notificationKey ? event.attachment : undefined);
  return { notificationKey, ...(incoming.text && { notificationPreview: incoming.text }),
    ...(attachment && { notificationAttachment: attachment }) };
}

export function createAvitoMessenger({ provider, records, clock = Date.now }) {
  const cache = new Map();
  const knownChats = new Map();
  const readReceipts = new Map();
  const receiptQueue = new Map();
  const receiptAttempts = new Map();
  const receiptProfileBackoffs = new Map();
  const activeReceiptProfiles = new Set();
  const refreshes = new Map();
  const scopeKey = ({ tenantId, branchId }) => JSON.stringify([tenantId, branchId]) + ':';
  let nextReceiptBatch = 0;

  function rememberReceipt(receiptKey, message) {
    if (message?.direction !== 'outgoing' || message.deliveryStatus !== 'read' || !message.deliveryUpdatedAt) return;
    const readAt = readReceipts.get(receiptKey);
    if (readAt && readAt >= message.deliveryUpdatedAt) return;
    readReceipts.delete(receiptKey);
    readReceipts.set(receiptKey, message.deliveryUpdatedAt);
    if (readReceipts.size > receiptCacheLimit) readReceipts.delete(readReceipts.keys().next().value);
  }

  function checkQueuedReceipts() {
    const now = clock();
    for (const [chatKey, entry] of receiptQueue) {
      if (entry.expiresAt <= now || readReceipts.has(entry.receiptKey)) receiptQueue.delete(chatKey);
    }
    if (now < nextReceiptBatch) return;
    const checkedProfiles = new Set();
    for (const [chatKey, entry] of receiptQueue) {
      if (activeReceiptProfiles.size >= receiptConcurrency) break;
      if (activeReceiptProfiles.has(entry.profileKey) || (receiptProfileBackoffs.get(entry.profileKey) ?? 0) > now) continue;
      receiptQueue.delete(chatKey);
      nextReceiptBatch = now + receiptCheckInterval;
      activeReceiptProfiles.add(entry.profileKey);
      checkedProfiles.add(entry.profileKey);
      receiptAttempts.delete(entry.receiptKey);
      receiptAttempts.set(entry.receiptKey, now + receiptRetryInterval);
      if (receiptAttempts.size > receiptCacheLimit) receiptAttempts.delete(receiptAttempts.keys().next().value);
      Promise.resolve().then(entry.check).catch((error) => {
        if (error?.code === 'AVITO_RATE_LIMITED') {
          const backoff = error.retryAfter ? error.retryAfter * 1_000 : receiptRetryInterval;
          nextReceiptBatch = Math.max(nextReceiptBatch, clock() + backoff);
        } else if (receiptAccessErrors.has(error?.code)) {
          receiptProfileBackoffs.delete(entry.profileKey);
          receiptProfileBackoffs.set(entry.profileKey, clock() + receiptAccessBackoff);
          if (receiptProfileBackoffs.size > receiptCacheLimit) {
            receiptProfileBackoffs.delete(receiptProfileBackoffs.keys().next().value);
          }
        }
      }).finally(() => { activeReceiptProfiles.delete(entry.profileKey); });
    }
    if (!checkedProfiles.size) return;
    // Let other profiles take the next slots while keeping each profile's chats in order.
    for (const [chatKey, entry] of [...receiptQueue]) {
      if (!checkedProfiles.has(entry.profileKey)) continue;
      receiptQueue.delete(chatKey);
      receiptQueue.set(chatKey, entry);
    }
  }

  function invalidate(binding, connectionId = binding.id) {
    const scope = scopeKey(binding) + (connectionId ? connectionId + ':' : '');
    for (const key of cache.keys()) {
      if (key.startsWith(scope)) cache.delete(key);
    }
  }

  function memo(key, read) {
    const old = cache.get(key);
    if (old && old.until > clock()) return old.promise;
    const entry = { until: Infinity };
    entry.promise = Promise.resolve().then(read).finally(() => { entry.until = clock() + 12_000; });
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > 320) cache.delete(cache.keys().next().value);
    return entry.promise;
  }

  function remember(key, chat) {
    knownChats.delete(key);
    knownChats.set(key, { chat, until: clock() + 15 * 60_000 });
    if (knownChats.size > 2000) knownChats.delete(knownChats.keys().next().value);
  }

  async function unreadChats(token, profile) {
    const result = new Map();
    const deadline = clock() + 7000;
    let offset = 0;
    do {
      const { chats, nextOffset } = await provider.listChats(token, profile, { unreadOnly: true, limit: 100, offset });
      for (const chat of chats) result.set(chat.id, Math.max(1, chat.unread));
      offset = Number.isSafeInteger(nextOffset) && nextOffset > offset && nextOffset <= 1000 ? nextOffset : null;
    } while (offset !== null && clock() < deadline);
    return result;
  }

  function sameGrant(binding, expected) {
    const live = records.activeGrant(binding, { generationId: expected.id });
    if (live?.id !== expected.id) missing();
    return live;
  }

  async function renew(binding, grant, authorize) {
    const key = scopeKey(binding) + grant.id;
    const live = sameGrant(binding, grant);
    if (live.revision !== grant.revision) return live;
    if (!refreshes.has(key)) {
      authorize();
      const task = provider.refreshAccessToken(live.tokens.refreshToken).then(tokens => {
        records.updateGrant(binding, live, tokens);
        return sameGrant(binding, grant);
      }).catch(error => {
        const current = sameGrant(binding, grant);
        if (current.revision !== live.revision) return current;
        if (['AVITO_REQUEST_REJECTED', 'AVITO_TOKEN_REJECTED'].includes(error?.code)) {
          throw new RequestError(409, 'Переподключите Avito в настройках филиала.', 'AVITO_RECONNECT');
        }
        throw error;
      }).finally(() => { refreshes.delete(key); });
      refreshes.set(key, task);
    }
    return refreshes.get(key);
  }

  async function call(binding, grant, authorize, operation) {
    authorize();
    let active = sameGrant(binding, grant);
    if (active.tokens.expiresAt <= clock() + 15_000) active = await renew(binding, active, authorize);
    authorize();
    try {
      return await operation(active.tokens.accessToken, active.profileId);
    } catch (error) {
      if (error?.code !== 'AVITO_TOKEN_REJECTED') throw error;
      active = await renew(binding, active, authorize);
      authorize();
      return operation(active.tokens.accessToken, active.profileId);
    }
  }

  function forScope(binding) {
    const getGrant = (selector) => records.activeGrant(binding, selector);
    const key = (grant, label) => scopeKey(binding) + grant.connectionId + ':' + grant.id + ':' + label;
    const receiptKey = (grant, chatId, messageId) => key(grant, 'receipt:' + JSON.stringify([chatId, messageId]));
    function target(id) {
      const match = avitoChat.exec(id);
      // Older client URLs used the current credential generation as the connection identifier.
      const grant = match && (getGrant({ connectionId: match[1] }) ?? getGrant({ generationId: match[1] }));
      if (!grant) missing();
      return { grant, chatId: match[2] };
    }
    function presentChat(grant, { id, latestIncoming, lastMessageId, ...chat }, readOnly) {
      const readAt = lastMessageId && readReceipts.get(receiptKey(grant, id, lastMessageId));
      return {
        ...chat,
        ...(readAt && { lastMessageDeliveryStatus: 'read', deliveryUpdatedAt: readAt }),
        id: prefix + grant.connectionId + ':' + id,
        connectionId: prefix + grant.connectionId,
        accountName: accountName(grant),
        provider: 'avito',
        threadKey: grant.profileId + ':' + id,
        canSend: !readOnly,
        canAttach: false,
        textLimit: 1000,
      };
    }

    function queueReceipts(grant, chats, authorize) {
      const now = clock();
      const profileKey = key(grant, '');
      if ((receiptProfileBackoffs.get(profileKey) ?? 0) > now) return;
      for (const { id, lastMessageId, lastMessageDeliveryStatus } of chats) {
        const chatKey = key(grant, 'chat:' + id);
        const messageKey = lastMessageId && receiptKey(grant, id, lastMessageId);
        if (!messageKey || lastMessageDeliveryStatus !== 'sent' || readReceipts.has(messageKey) ||
            (receiptAttempts.get(messageKey) ?? 0) > now) {
          receiptQueue.delete(chatKey);
          continue;
        }
        if (receiptQueue.size >= receiptQueueLimit && !receiptQueue.has(chatKey)) continue;
        receiptQueue.set(chatKey, {
          profileKey, receiptKey: messageKey, expiresAt: now + receiptQueueLifetime,
          async check() {
            // V2 lists the latest outgoing message. The recipient's receipt comes from V3 history.
            const { messages: [message] } = await call(binding, grant, authorize,
              (token, profileId) => provider.getMessages(token, profileId, id, { limit: 1 }));
            authorize();
            sameGrant(binding, grant);
            if (message?.id === lastMessageId) rememberReceipt(messageKey, message);
          },
        });
      }
    }

    async function profileInbox(profile, { readOnly, offset, authorize }) {
      const connection = { id: prefix + profile.id, provider: 'avito', name: accountName(profile) };
      let grant, result, unread;
      try {
        grant = getGrant({ connectionId: profile.id });
        if (!grant) return null;
        [result, unread] = await Promise.all([
          memo(key(grant, 'list:' + offset), () => call(binding, grant, authorize,
            (token, profileId) => provider.listChats(token, profileId, { offset }))),
          memo(key(grant, 'unread'), () => call(binding, grant, authorize, unreadChats)).catch(() => null),
        ]);
        authorize();
        sameGrant(binding, grant);
      } catch (error) {
        authorize();
        if (!records.connection(binding, profile.id)) return null;
        return { connection: { ...connection, inboxError: inboxError(error) }, conversations: [], unread: 0, nextOffset: null };
      }
      const chats = result.chats.filter(({ id }) => chatIdPattern.test(id));
      const noticeKeys = new Map();
      for (const { id, payload } of records.listEvents(binding, 50, grant.profileId)) {
        if (payload?.authorId && payload.authorId !== grant.profileId && payload.type !== 'system' &&
            !noticeKeys.has(payload.chatId)) {
          noticeKeys.set(payload.chatId, { id, created: payload.created, text: avitoNotificationText(payload.content?.text),
            attachment: avitoNotificationAttachment(payload) });
        }
      }
      const counts = new Map(unread ?? []);
      for (const chat of chats) counts.set(chat.id, Math.max(counts.get(chat.id) ?? 0, chat.unread));
      for (const chat of chats) remember(key(grant, 'chat:' + chat.id), chat);
      return {
        connection,
        grant,
        chats,
        conversations: chats.map(chat => presentChat(grant, {
          ...chat, unread: counts.get(chat.id),
          ...(counts.get(chat.id) > 0 && incomingNotice(chat, noticeKeys.get(chat.id))),
        }, readOnly)),
        unread: [...counts.values()].reduce((sum, count) => sum + count, 0),
        nextOffset: result.nextOffset,
      };
    }

    return {
      provider: 'avito',
      readLimit: 'avito_messenger_read',
      sendLimit: 'avito_messenger_send',
      owns(id) { return typeof id === 'string' && id.startsWith(prefix); },
      async inbox({ readOnly, offset, authorize, authorizeReceipt = authorize, connectionId }) {
        authorize();
        const accounts = records.connections(binding).filter(({ id }) => connectionId === undefined || prefix + id === connectionId);
        if (connectionId !== undefined && accounts.length === 0) missing();
        const pages = [];
        for (let start = 0; start < accounts.length; start += 4) {
          const batch = await Promise.all(accounts.slice(start, start + 4).map(profile => profileInbox(profile, { readOnly, offset, authorize })));
          pages.push(...batch.filter(Boolean));
        }
        authorize();
        if (!pages.length) return null;
        if (!readOnly) {
          for (const { grant, chats } of pages) {
            if (grant) queueReceipts(grant, chats, authorizeReceipt);
          }
          checkQueuedReceipts();
        }
        const accountOffsets = Object.fromEntries(pages.filter(page => Number.isSafeInteger(page.nextOffset))
          .map(page => [page.connection.id, page.nextOffset]));
        const offsets = Object.values(accountOffsets);
        return {
          ...(pages.length === 1 && { connection: pages[0].connection }),
          connections: pages.map(page => page.connection),
          conversations: pages.flatMap(page => page.conversations),
          unread: pages.reduce((total, page) => total + page.unread, 0),
          nextOffset: offsets.length ? Math.min(...offsets) : null,
          accountOffsets,
        };
      },
      async contactConversation(id, authorize) {
        authorize();
        const { grant, chatId } = target(id);
        const cacheKey = key(grant, 'chat:' + chatId);
        const cached = knownChats.get(cacheKey);
        const chat = cached && cached.until > clock() ? cached.chat
          : await call(binding, grant, authorize, (token, profile) => provider.getChat(token, profile, chatId));
        authorize();
        sameGrant(binding, grant);
        remember(cacheKey, chat);
        return presentChat(grant, chat, false);
      },
      taggedConversation({ ref, summary }, { readOnly, authorize }) {
        authorize();
        const at = ref.threadKey.indexOf(':');
        if (at < 1) return null;
        const grant = getGrant({ profileId: ref.threadKey.slice(0, at) });
        if (!grant) return null;
        const id = ref.threadKey.slice(at + 1);
        if (!chatIdPattern.test(id)) return null;
        const cached = knownChats.get(key(grant, 'chat:' + id));
        const externalPeerId = ref.contactKey.startsWith('peer:') ? ref.contactKey.slice(5) : undefined;
        return presentChat(grant, cached && cached.until > clock()
          ? cached.chat
          : { ...summary, id, externalPeerId, preview: '', unread: 0 }, readOnly);
      },
      async messages(id, { offset, authorize }) {
        authorize();
        const { grant, chatId } = target(id);
        const result = await memo(key(grant, 'messages:' + chatId + ':' + offset), () => call(binding, grant, authorize,
          (token, profile) => provider.getMessages(token, profile, chatId, { offset })));
        authorize();
        sameGrant(binding, grant);
        const latest = offset === 0 && result.messages[0];
        if (latest) rememberReceipt(receiptKey(grant, chatId, latest.id), latest);
        return {
          messages: result.messages.toReversed(),
          readThrough: offset === 0 ? result.messages[0]?.id ?? null : null,
          nextOffset: result.nextOffset,
        };
      },
      async markRead(id, through, authorize) {
        authorize();
        requireText(through, 'последнее прочитанное сообщение', 200);
        const { grant, chatId } = target(id);
        const { messages } = await call(binding, grant, authorize,
          (token, profile) => provider.getMessages(token, profile, chatId, { limit: 1 }));
        if (messages[0]?.id !== through) return { unread: 1 };
        await call(binding, grant, authorize, (token, profile) => provider.markRead(token, profile, chatId));
        invalidate(binding, grant.connectionId);
        authorize();
        sameGrant(binding, grant);
        return { unread: 0 };
      },
      async send(id, input, authorize) {
        authorize();
        const { grant, chatId } = target(id);
        if (!input || input.attachment != null || !sendIdPattern.test(input.requestId ?? '')) {
          throw new RequestError(400, 'В Avito можно отправить текстовое сообщение.', 'AVITO_SEND_INPUT');
        }
        const text = requireText(input.text, 'сообщение', 1000);
        const reservation = { generationId: grant.id, chatId, requestId: input.requestId.toLowerCase(),
          textHash: createHash('sha256').update(text).digest('hex') };
        const outcome = records.reserveSend(binding, reservation);
        if (outcome.status === 'sent') return { message: outcome.message };
        if (outcome.status !== 'reserved') {
          throw new RequestError(409, 'Проверьте чат в Avito перед повторной отправкой.', 'AVITO_SEND_UNCONFIRMED');
        }
        let dispatched = false;
        let message;
        try {
          message = await call(binding, grant, authorize, (token, profile) => {
            dispatched = true;
            return provider.sendText(token, profile, chatId, text);
          });
        } catch (error) {
          if (!dispatched || ['AVITO_ACCESS_DENIED', 'AVITO_CHAT_NOT_FOUND', 'AVITO_RATE_LIMITED',
            'AVITO_TOKEN_REJECTED', 'AVITO_RECONNECT', 'AVITO_SUBSCRIPTION_REQUIRED', 'AVITO_BAD_REQUEST'].includes(error?.code)) {
            records.cancelSend(binding, reservation);
          }
          throw error;
        }
        const saved = records.completeSend(binding, reservation, message);
        invalidate(binding, grant.connectionId);
        authorize();
        sameGrant(binding, grant);
        if (!saved) throw new RequestError(409, 'Проверьте чат в Avito перед повторной отправкой.', 'AVITO_SEND_UNCONFIRMED');
        return { message };
      },
    };
  }

  return { forScope, invalidate, hasConnection: (scope) => Boolean(records.connection(scope)) };
}
