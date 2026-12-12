import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { createMaxMedia, maxAttachmentMetadata, MAX_FILE_READY, normalizeMaxFile } from './max-messenger-media.mjs';
import { decodeMaxFrame, encodeMaxFrame, MAX_FRAME_BYTES } from './max-messenger-wire.mjs';

const MAX_SOCKET_URL = 'wss://api.oneme.ru/websocket';
const MAX_WEB_ORIGIN = 'https://web.max.ru';
const MAX_CHATS = 40;
const MAX_MESSAGES = 25;
const MAX_EVENTS_DURING_SYNC = 150;
const MAX_OUTGOING_TEXT = 4000;
const RECEIPT_SUBSCRIPTION_RETRY_MS = 60_000;
const operations = {
  ping: 1,
  reconnect: 3,
  handshake: 6,
  login: 19,
  contacts: 32,
  history: 49,
  sendMessage: 64,
  chatSubscribe: 75,
  qr: 288,
  qrStatus: 289,
  qrConfirm: 291,
  message: 128,
  readMark: 130,
};
const dialogEvents = new Set([operations.message, operations.readMark, 135, 154, 155]);

class MaxTransportError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function unavailable() {
  return new MaxTransportError('MAX_TRANSPORT_UNAVAILABLE', 'Соединение с MAX прервано.');
}

function rejected() {
  return new MaxTransportError('MAX_REQUEST_REJECTED', 'MAX отклонил запрос.');
}

function timedOut() {
  return new MaxTransportError('MAX_REQUEST_TIMEOUT', 'MAX не ответил на запрос.');
}

function expiredSession() {
  return new MaxTransportError('MAX_SESSION_EXPIRED', 'Войдите в MAX заново по QR-коду.');
}

function uncertainDelivery() {
  return new MaxTransportError('MAX_DELIVERY_UNCERTAIN', 'MAX не подтвердил отправку. Проверьте переписку перед повтором.');
}

function openMaxSocket() {
  return new WebSocket(MAX_SOCKET_URL, {
    origin: MAX_WEB_ORIGIN,
    handshakeTimeout: 15000,
    followRedirects: false,
    perMessageDeflate: false,
    maxPayload: MAX_FRAME_BYTES + 10,
  });
}

function connectSocket(createSocket, signal, onEvent, maySync) {
  if (signal?.aborted) throw unavailable();
  const startedAt = performance.now();
  const socket = createSocket();
  const opened = Promise.withResolvers();
  const closed = Promise.withResolvers();
  const connection = new AbortController();
  const pending = new Map();
  const startupEvents = [];
  const startupRequestsLeft = new Map([
    [operations.handshake, 1], [operations.login, 1],
    [operations.contacts, 2], [operations.history, 2], [operations.chatSubscribe, 2],
  ]);
  let sawReconnect = false;
  let sequence = 0;
  let heartbeat;
  const connectTimeout = setTimeout(() => stop('handshake_timeout'), 16000);

  function elapsedMs() {
    return Math.round(performance.now() - startedAt);
  }

  function traceStartup(event, opcode, seq) {
    startupEvents.push({ event, ms: elapsedMs(), ...(opcode !== undefined && { opcode }), ...(seq !== undefined && { seq }) });
  }

  function stop(reason, { closeCode, opcode } = {}, error = unavailable()) {
    if (connection.signal.aborted) return;
    const cause = { reason, ...(closeCode !== undefined && { closeCode }), ...(opcode !== undefined && { opcode }),
      startup: { elapsedMs: elapsedMs(), events: startupEvents.slice() } };
    error.closeCause = cause;
    connection.abort();
    signal?.removeEventListener('abort', abort);
    clearTimeout(connectTimeout);
    clearInterval(heartbeat);
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
    opened.reject(error);
    if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
    closed.resolve(cause);
  }

  function abort() {
    stop('local_abort');
  }

  function send(frame) {
    socket.send(encodeMaxFrame(frame), (error) => { if (error) stop('socket_error'); });
  }

  function request(opcode, payload, { optional = false } = {}) {
    return new Promise((resolve, reject) => {
      if (connection.signal.aborted || socket.readyState !== WebSocket.OPEN || sequence >= 32767) {
        stop(sequence >= 32767 ? 'sync_stop' : 'socket_error');
        reject(unavailable());
        return;
      }
      const seq = ++sequence;
      const tracesLeft = startupRequestsLeft.get(opcode);
      if (tracesLeft) {
        startupRequestsLeft.set(opcode, tracesLeft - 1);
        traceStartup('request', opcode, seq);
      }
      const timer = setTimeout(() => {
        if (!optional) {
          const reason = opcode === operations.ping ? 'heartbeat_timeout'
            : opcode === operations.handshake ? 'handshake_timeout' : 'request_timeout';
          stop(reason, { opcode });
          return;
        }
        pending.delete(seq);
        reject(timedOut());
      }, 20000);
      pending.set(seq, { opcode, resolve, reject, timer, trace: Boolean(tracesLeft) });
      try {
        send({ cmd: 0, seq, opcode, payload });
      } catch {
        stop('socket_error');
      }
    });
  }

  signal?.addEventListener('abort', abort, { once: true });
  socket.once('open', () => {
    clearTimeout(connectTimeout);
    traceStartup('open');
    opened.resolve();
  });
  socket.once('close', (closeCode) => {
    const validCode = Number.isInteger(closeCode) && closeCode >= 1000 && closeCode <= 4999;
    stop('socket_closed', validCode ? { closeCode } : undefined);
  });
  socket.on('error', () => stop('socket_error'));
  socket.on('message', (raw, binary) => {
    if (connection.signal.aborted) return;
    try {
      const { cmd, seq, opcode, payload } = decodeMaxFrame(raw, binary);
      if (cmd === 0 && opcode === operations.reconnect && !sawReconnect) {
        sawReconnect = true;
        traceStartup('provider_reconnect', opcode);
      }
      if (cmd === 0 && opcode === operations.ping) {
        send({ cmd: 1, seq, opcode });
        return;
      }
      const current = pending.get(seq);
      if (cmd !== 0 && current?.opcode === opcode) {
        clearTimeout(current.timer);
        pending.delete(seq);
        const isRejected = Boolean(payload?.error);
        if (current.trace) traceStartup(isRejected ? 'reject' : 'reply', opcode, seq);
        if (isRejected) current.reject(rejected());
        else current.resolve(payload || {});
        return;
      }
      if (opcode === MAX_FILE_READY) {
        onEvent(payload || {}, opcode);
        return;
      }
      if (!dialogEvents.has(opcode) || !maySync()) return;

      if (cmd === 0 && opcode === operations.message && payload?.message?.id != null) {
        const chatId = providerId(payload.chatId ?? payload.chat?.id ?? payload.message.chatId);
        const messageId = providerId(payload.message.id);
        if (chatId && messageId) {
          send({ cmd: 1, seq, opcode, payload: { chatId: BigInt(chatId), messageId: BigInt(messageId) } });
        }
      }
      onEvent(payload || {}, opcode);
    } catch {
      stop('invalid_frame', undefined, new MaxTransportError('MAX_INVALID_REPLY', 'MAX прислал ответ в неизвестном формате.'));
    }
  });

  return {
    opened: opened.promise,
    closed: closed.promise,
    signal: connection.signal,
    stop,
    request,
    keepAlive() {
      heartbeat = setInterval(() => {
        void request(operations.ping, { interactive: true }).catch((error) => {
          if (error.code === 'MAX_REQUEST_REJECTED') stop('heartbeat_rejected', { opcode: operations.ping });
        });
      }, 30000);
      heartbeat.unref();
    },
  };
}

function providerId(value) {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') return '';
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return '';
  const id = String(value);
  if (!/^-?[1-9]\d{0,19}$/.test(id)) return '';
  const exact = BigInt(id);
  return exact >= -(1n << 63n) && exact <= (1n << 64n) - 1n ? id : '';
}

function wireId(id) {
  const number = Number(id);
  return Number.isSafeInteger(number) ? number : BigInt(id);
}

function timestamp(value) {
  const time = typeof value === 'number' || typeof value === 'string' ? Number(value) : 0;
  return Number.isSafeInteger(time) && time > 0 && time <= 8.64e15 ? time : 0;
}

function nameText(value) {
  return typeof value === 'string' ? value.trim().slice(0, 160) : '';
}

function person(contact) {
  const name = contact?.names?.find?.((entry) => entry?.firstName || entry?.name) || contact;
  return nameText([nameText(name?.firstName || name?.name), nameText(name?.lastName)].filter(Boolean).join(' '))
    || nameText(contact?.title || contact?.displayName);
}

function values(value) {
  return value && typeof value === 'object' ? Object.values(value) : [];
}

function peerIds(chat) {
  return (Array.isArray(chat.participants)
    ? chat.participants.map((peer) => providerId(peer?.id ?? peer?.userId ?? peer))
    : Object.keys(chat.participants || {}).map(providerId)).filter(Boolean);
}

function chatType(chat) {
  return nameText(chat.type ?? chat.chatType).toUpperCase();
}

function canPost(chat) {
  if (chat.readOnly === true || chat.canSend === false || chat.canWrite === false) return false;
  return (chatType(chat) !== 'CHANNEL' && chat.isChannel !== true) || chat.canSend === true || chat.canWrite === true;
}

const directChatTypes = new Set(['DIALOG', 'DIRECT', 'PRIVATE', 'PERSONAL']);
const groupChatTypes = new Set(['CHANNEL', 'CHAT', 'GROUP']);

function directPeer(chat, accountId, peers) {
  const type = chatType(chat);
  if (peers.length > 2 || chat.isChannel === true || chat.isGroup === true || groupChatTypes.has(type)) return null;
  const others = peers.filter((id) => id !== accountId);
  if (others.length > 1) return null;
  const [other] = others;
  const contactId = providerId(chat.contact?.id ?? chat.contact?.userId);
  if (!directChatTypes.has(type) && (type || !other || contactId !== other)) return undefined;
  const remoteId = other || contactId;
  if (!remoteId || remoteId === accountId) return undefined;
  return remoteId;
}

function directPhone(chat, remoteId, contacts, embedded) {
  if (!remoteId) return remoteId;
  const contact = contacts.get(remoteId);
  const contactId = providerId(chat.contact?.id ?? chat.contact?.userId);
  const matched = contactId === remoteId ? chat.contact : undefined;
  let value;
  if (contact?.phoneKnown) value = contact.profile.phone;
  else if (matched && Object.hasOwn(matched, 'phone')) value = matched.phone;
  else if (embedded && Object.hasOwn(embedded, 'phone')) value = embedded.phone;
  else return undefined;
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) return null;
  const phone = String(value).trim();
  if (phone.length > 32 || !/^\+?[\d ().-]+$/.test(phone)) return null;
  const digits = phone.replace(/\D/g, '');
  return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
}

function messageSenderId(raw) {
  return providerId(raw?.sender?.id ?? raw?.sender?.userId) || providerId(raw?.sender) || providerId(raw?.senderId);
}

function asMessage(raw, accountId) {
  const id = providerId(raw?.id);
  const time = timestamp(raw?.time ?? raw?.timestamp);
  const senderId = messageSenderId(raw);
  const text = typeof raw?.text === 'string' ? raw.text.slice(0, 12000) : '';
  const attachment = maxAttachmentMetadata(raw);
  if (!id || !time || !senderId || (!text.trim() && !attachment)) return null;
  return {
    id,
    text,
    direction: senderId === accountId ? 'outgoing' : 'incoming',
    createdAt: new Date(time).toISOString(),
    ...(attachment ? { attachment } : {}),
  };
}

function sessionToken(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 8192 ? value : '';
}

function qrUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) return '';
  try {
    const url = new URL(value);
    const allowedHost = ['max.ru', 'oneme.ru'].some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
    return url.protocol === 'https:' && allowedHost && !url.port && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

async function waitForQr(connection, onQr) {
  const qr = await connection.request(operations.qr);
  const url = qrUrl(qr.qrLink);
  const expiresAt = timestamp(qr.expiresAt);
  if (!url || !qr.trackId || expiresAt <= Date.now() || expiresAt > Date.now() + 10 * 60000) {
    throw new MaxTransportError('MAX_QR_UNAVAILABLE', 'MAX не выдал действующий QR-код.');
  }
  await onQr?.({ url, expiresAt });
  const interval = Math.max(1000, Math.min(Number(qr.pollingInterval) || 3000, 10000));
  while (Date.now() < expiresAt) {
    const remaining = expiresAt - Date.now();
    await delay(Math.min(interval, remaining), undefined, { signal: connection.signal });
    if (remaining <= interval || Date.now() >= expiresAt) break;
    const state = await connection.request(operations.qrStatus, { trackId: qr.trackId });
    if (!state.status?.loginAvailable) continue;
    const confirmation = await connection.request(operations.qrConfirm, { trackId: qr.trackId });
    const token = sessionToken(confirmation.tokenAttrs?.LOGIN?.token);
    if (!token) {
      throw new MaxTransportError('MAX_CONFIRMATION_REQUIRED', 'Подтвердите вход в официальном приложении MAX.');
    }
    return token;
  }
  throw new MaxTransportError('MAX_QR_EXPIRED', 'QR-код MAX истёк. Запросите новый.');
}

const client = {
  deviceType: 'WEB',
  locale: 'ru',
  deviceLocale: 'ru',
  osVersion: 'Linux',
  deviceName: 'Сервис SOLVE',
  headerUserAgent: 'Mozilla/5.0',
  appVersion: '26.19.2',
  screen: '1440x900 1.0x',
  timezone: 'Europe/Moscow',
  clientSessionId: 1,
  buildNumber: 6733,
};

function participant(chat, id) {
  if (!id || !chat.participants || typeof chat.participants !== 'object' || Array.isArray(chat.participants)) return undefined;
  return Object.getOwnPropertyDescriptor(chat.participants, id)?.value;
}

function eventChatId(event) {
  return providerId(event.chatId ?? event.chat?.id ?? event.chat?.chatId ?? event.message?.chatId);
}

function createDialogSync(connection, accountId, onConversation, maySync, media) {
  const chats = new Map();
  const contacts = new Map();
  const receiptSubscriptions = new Map();

  function requestReceiptSubscription(id, subscribe) {
    // MAX can deliver the peer's read mark only to sessions subscribed to this dialog.
    return connection.request(operations.chatSubscribe, { chatId: wireId(id), subscribe }, { optional: true });
  }

  function watchReadReceipts(id) {
    const data = chats.get(id)?.data;
    if (!data || !maySync() || connection.signal.aborted
      || !directPeer(data, accountId, [...new Set(peerIds(data))])) return;
    const previous = receiptSubscriptions.get(id);
    if (previous) {
      receiptSubscriptions.delete(id);
      receiptSubscriptions.set(id, previous);
      if (previous.retryAt === undefined || Date.now() < previous.retryAt) return;
    } else if (receiptSubscriptions.size >= MAX_CHATS) {
      const oldest = receiptSubscriptions.keys().next().value;
      // An acknowledgement may get lost. Evict the provider subscription even if its status is uncertain.
      receiptSubscriptions.delete(oldest);
      void requestReceiptSubscription(oldest, false).catch(() => {});
    }
    const attempt = {};
    receiptSubscriptions.set(id, attempt);
    void requestReceiptSubscription(id, true).catch(() => {
      attempt.retryAt = Date.now() + RECEIPT_SUBSCRIPTION_RETRY_MS;
    });
  }

  function saveContacts(raw, { limit = 1000, complete = false } = {}) {
    for (const contact of values(raw).slice(0, limit)) {
      const id = providerId(contact?.id ?? contact?.userId);
      if (!id) continue;
      if (!contacts.has(id) && contacts.size >= 1000) contacts.delete(contacts.keys().next().value);
      const previous = contacts.get(id);
      const profile = { ...previous?.profile, ...contact };
      if (complete) profile.phone = contact.phone;
      contacts.set(id, { profile, phoneKnown: complete || Object.hasOwn(contact, 'phone') || previous?.phoneKnown });
    }
  }

  function saveChat(raw, id = providerId(raw?.id ?? raw?.chatId)) {
    if (!id) return null;
    let chat = chats.get(id);
    if (!chat) {
      if (chats.size >= 200) chats.delete(chats.keys().next().value);
      chat = { data: {}, messages: new Map(), mark: 0, participantMark: 0 };
      chats.set(id, chat);
    }
    if (raw && typeof raw === 'object') chat.data = { ...chat.data, ...raw };
    const mark = timestamp(participant(chat.data, accountId));
    if (mark > chat.participantMark) {
      chat.participantMark = mark;
      chat.mark = Math.max(chat.mark, mark);
    }
    return chat;
  }

  async function emit(id, chat, entries, initial = false, incomingEventId) {
    if (!maySync()) return;
    const messageEntries = new Map();
    const videoEntries = new Map();
    for (const raw of entries) {
      if (raw?.chatId != null && providerId(raw.chatId) !== id) continue;
      const message = asMessage(raw, accountId);
      if (!message) continue;
      messageEntries.set(message.id, message);
      chat.messages.set(message.id, message);
      if (message.attachment?.kind === 'video' && !message.attachment.streamUrl) videoEntries.set(message.id, raw);
    }
    const ordered = [...chat.messages.values()].sort(byChronology);
    const marked = ordered.findLast((message) => Date.parse(message.createdAt) <= chat.mark);
    chat.messages = new Map(ordered.slice(-MAX_MESSAGES * 2).map((message) => [message.id, message]));
    const data = chat.data;
    let readThrough = marked;
    if (initial) {
      const unread = [data.newMessages, data.unreadCount, data.unread]
        .find((count) => Number.isSafeInteger(count) && count >= 0);
      if (unread !== undefined) {
        const lastMessageTime = timestamp(data.lastMessage?.time ?? data.lastMessage?.timestamp);
        const lastMessageId = providerId(data.lastMessage?.id);
        const snapshotEnd = lastMessageTime && lastMessageId
          ? { id: lastMessageId, createdAt: new Date(lastMessageTime).toISOString() } : null;
        const snapshot = snapshotEnd ? ordered.filter((message) => byChronology(message, snapshotEnd) <= 0) : ordered;
        const incoming = snapshot.filter((message) => message.direction === 'incoming');
        readThrough = unread === 0 ? snapshot.at(-1) : incoming.at(-unread - 1);
        if (snapshotEnd) chat.mark = Math.min(chat.mark, lastMessageTime);
        if (unread > 0) {
          // A participant marker from the login payload can disagree with the chat's current unread count.
          const firstUnread = incoming.at(-Math.min(unread, incoming.length));
          if (firstUnread) chat.mark = Math.min(chat.mark, Date.parse(firstUnread.createdAt) - 1);
        }
      }
    }
    const peers = [...new Set(peerIds(data))];
    const other = peers.find((id) => id !== accountId);
    const embedded = Array.isArray(data.participants)
      ? data.participants.find((peer) => providerId(peer?.id ?? peer?.userId) === other)
      : participant(data, other);
    const externalPeerId = directPeer(data, accountId, peers);
    if (chat.peerRead && chat.peerRead.id !== externalPeerId) chat.peerRead = undefined;
    const peerReadAt = externalPeerId && Math.max(timestamp(participant(data, externalPeerId)), chat.peerRead?.at ?? 0);
    const contactId = providerId(data.contact?.id ?? data.contact?.userId);
    const contactName = contactId === accountId ? '' : person(data.contact);
    const peerName = person(contacts.get(externalPeerId ?? other)?.profile) || person(embedded);
    const lastSenderName = messageSenderId(data.lastMessage) === (externalPeerId ?? other) ? person(data.lastMessage?.sender) : '';
    const incoming = externalPeerId && incomingEventId && entries.find((raw) =>
      providerId(raw?.id) === incomingEventId && messageSenderId(raw) === externalPeerId &&
      (raw.chatId == null || providerId(raw.chatId) === id));
    const notificationName = externalPeerId && ((contactId === externalPeerId ? contactName : '') || peerName || person(incoming?.sender) || lastSenderName);
    const name = nameText(data.title) || (externalPeerId ? notificationName : contactName || peerName || lastSenderName)
      || (peers.length === 1 && peers[0] === accountId ? 'Избранное' : `Чат ${id}`);
    const phone = directPhone(data, externalPeerId, contacts, embedded);
    await onConversation?.({
      id,
      name,
      canSend: canPost(data),
      ...(phone !== undefined ? { phone } : {}),
      ...(externalPeerId !== undefined ? { externalPeerId } : {}),
      ...(peerReadAt ? { peerReadAt } : {}),
      ...(notificationName || notificationName === null ? { notificationName } : {}),
      messages: [...messageEntries.values()].sort(byChronology),
      ...(readThrough ? { readThrough: readThrough.id } : {}),
    }, incomingEventId);
    if (!onConversation) return;
    for (const [messageId, raw] of videoEntries) {
      const message = messageEntries.get(messageId);
      media.prefetchVideo({
        message: raw, chatId: wireId(id), messageId: wireId(messageId), maySync, live: messageId === incomingEventId,
        onSource: (streamUrl) => onConversation({
          id, messages: [{ ...message, attachment: { ...message.attachment, streamUrl } }],
        }),
      });
    }
  }

  async function initial(data, bufferedEvents) {
    if (!maySync()) return;
    saveContacts(data.contacts);
    const catalog = values(data.chats).slice(0, MAX_CHATS);
    for (const raw of catalog) saveChat(raw);
    for (const id of [...chats.keys()].reverse()) watchReadReceipts(id);
    const missingContacts = new Set();
    for (const chat of catalog) {
      const peers = [...new Set(peerIds(chat || {}))];
      const direct = directPeer(chat || {}, accountId, peers);
      if (direct && !contacts.get(direct)?.phoneKnown) missingContacts.add(direct);
      for (const peer of peers) if (!contacts.has(peer)) missingContacts.add(peer);
    }
    missingContacts.delete(accountId);
    const missing = [...missingContacts].slice(0, 100);
    if (missing.length) {
      const result = await read(operations.contacts, { contactIds: missing.map(wireId) });
      saveContacts(result.contacts, { complete: true });
    }

    const ids = [...chats.keys()];
    for (let from = 0; from < ids.length; from += 4) {
      if (connection.signal.aborted || !maySync()) return;
      await Promise.all(ids.slice(from, from + 4).map(async (id) => {
        const chat = chats.get(id);
        const result = await read(operations.history, {
          chatId: wireId(id), from: Date.now(), backward: MAX_MESSAGES, forward: 0, getMessages: true,
        });
        if (connection.signal.aborted || !maySync()) return;
        saveContacts(result.contacts);
        const messages = values(result.messages).slice(0, MAX_MESSAGES);
        if (chat.data.lastMessage) messages.push(chat.data.lastMessage);
        // A message can arrive live before the history response includes it. Import it with the event.
        const liveMessages = new Set(bufferedEvents.filter(([event, opcode]) =>
          opcode === operations.message && event.message && eventChatId(event) === id)
          .map(([event]) => providerId(event.message.id)).filter(Boolean));
        await emit(id, chat, messages.filter((message) => !liveMessages.has(providerId(message?.id))), true);
      }));
    }
  }

  async function read(opcode, body) {
    if (!maySync()) return {};
    try {
      return await connection.request(opcode, body, { optional: true });
    } catch (error) {
      if (error.code === 'MAX_REQUEST_REJECTED' || error.code === 'MAX_REQUEST_TIMEOUT') return {};
      throw error;
    }
  }

  function event(raw, opcode) {
    if (!maySync()) return Promise.resolve();
    saveContacts(raw.contacts, { limit: 100 });
    const id = eventChatId(raw);
    const updated = new Map();
    for (const entry of [...values(raw.chats).slice(0, MAX_CHATS), raw.chat]) {
      const chatId = providerId(entry?.id ?? entry?.chatId);
      if (!chatId) continue;
      updated.set(chatId, saveChat(entry, chatId));
      watchReadReceipts(chatId);
    }
    if (id) {
      const chat = saveChat(null, id);
      const reader = providerId(raw.userId);
      const mark = raw.setAsUnread === true ? 0 : timestamp(raw.mark);
      if (reader === accountId) chat.mark = Math.max(chat.mark, mark);
      else if (opcode === operations.readMark && reader && mark
        && reader === directPeer(chat.data, accountId, [...new Set(peerIds(chat.data))])) {
        const previous = chat.peerRead?.id === reader ? chat.peerRead.at : 0;
        chat.peerRead = { id: reader, at: Math.max(previous, mark) };
      }
      if (raw.message && timestamp(raw.message.time ?? raw.message.timestamp)
          >= timestamp(chat.data.lastMessage?.time ?? chat.data.lastMessage?.timestamp)) {
        chat.data.lastMessage = raw.message;
        watchReadReceipts(id);
      }
      updated.set(id, chat);
    }
    return Promise.all([...updated].map(([key, chat]) => {
      const message = key === id && raw.message ? raw.message : chat.data.lastMessage;
      const incomingEventId = key === id && opcode === operations.message ? providerId(raw.message?.id) : undefined;
      return emit(key, chat, message ? [message] : [], false, incomingEventId);
    }));
  }

  return {
    initial,
    event,
    watchReadReceipts,
    canSend(id) {
      const chat = chats.get(id);
      return chat ? canPost(chat.data) : false;
    },
  };
}

function byChronology(first, second) {
  return first.createdAt.localeCompare(second.createdAt) || first.id.localeCompare(second.id);
}

function sendThroughMax(connection, sync, media) {
  return async function sendMessage({ conversationId, text = '', attachment, clientId, authorize } = {}) {
    const chatId = providerId(conversationId);
    if (!chatId || !sync.canSend(chatId)) {
      throw new MaxTransportError('MAX_CONVERSATION_UNKNOWN', 'Отправка недоступна для этой переписки MAX.');
    }
    if (typeof text !== 'string' || text.length > MAX_OUTGOING_TEXT || (!text.trim() && !attachment)
      || !Number.isInteger(clientId) || clientId < 1 || clientId > 0x7fffffff) {
      throw new MaxTransportError('MAX_MESSAGE_INVALID', 'Проверьте текст сообщения и вложение.');
    }
    if (connection.signal.aborted) throw unavailable();
    const file = attachment ? normalizeMaxFile(attachment) : null;
    const attaches = file ? [await media.upload(file, authorize)] : [];
    await authorize?.();
    if (connection.signal.aborted) throw unavailable();
    if (!sync.canSend(chatId)) {
      throw new MaxTransportError('MAX_CONVERSATION_UNKNOWN', 'Отправка недоступна для этой переписки MAX.');
    }

    let reply;
    try {
      sync.watchReadReceipts(chatId);
      reply = await connection.request(operations.sendMessage, {
        chatId: wireId(chatId), message: { text, cid: clientId, elements: [], attaches }, notify: true,
      });
    } catch (error) {
      if (error.code === 'MAX_REQUEST_REJECTED') {
        throw new MaxTransportError('MAX_SEND_REJECTED', 'MAX отклонил отправку сообщения.');
      }
      throw uncertainDelivery();
    }
    const message = reply.message;
    const id = providerId(message?.id);
    const replyChat = message?.chatId ?? reply.chatId;
    if (!id || (replyChat != null && providerId(replyChat) !== chatId)) throw uncertainDelivery();
    const confirmedAttachment = maxAttachmentMetadata(message);
    const photoPreview = confirmedAttachment?.kind === 'photo' ? confirmedAttachment.previewUrl : undefined;
    const metadata = file ? {
      name: file.name, size: file.bytes.length, type: file.type,
      ...(photoPreview && { kind: 'photo', previewUrl: photoPreview }),
    } : confirmedAttachment;
    return {
      id,
      text: typeof message.text === 'string' ? message.text.slice(0, MAX_OUTGOING_TEXT) : text,
      direction: 'outgoing',
      createdAt: new Date(timestamp(message.time ?? message.timestamp) || Date.now()).toISOString(),
      ...(metadata ? { attachment: metadata } : {}),
    };
  };
}

export function createMaxTransport(createSocket = openMaxSocket, { uploadFile } = {}) {
  return async function connectMax({
    saved, signal, onQr, onConversation, onSession, maySync = () => true, clientSessionId = BigInt(Date.now()),
  } = {}) {
    let buffered = [];
    let receive;
    let connection;
    let media;
    try {
      const device = saved?.device || randomUUID();
      let token = sessionToken(saved?.token);
      if (saved && (!token || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(saved.device || ''))) {
        throw expiredSession();
      }

      connection = connectSocket(createSocket, signal, (event, opcode) => {
        if (opcode === MAX_FILE_READY) {
          media.ready(event);
          return;
        }
        if (!maySync()) return;
        if (receive) void receive(event, opcode).catch(() => connection.stop('sync_stop'));
        else if (buffered.length < MAX_EVENTS_DURING_SYNC) buffered.push([event, opcode]);
        else connection.stop('sync_stop');
      }, maySync);
      media = createMaxMedia(connection, uploadFile);
      await connection.opened;
      await connection.request(operations.handshake, { deviceId: device, userAgent: client, clientSessionId });
      connection.keepAlive();
      if (!token) token = await waitForQr(connection, onQr);

      let data;
      const requestChats = maySync();
      try {
        data = await connection.request(operations.login, {
          interactive: true, token, chatsSync: 0, contactsSync: 0, presenceSync: 0, draftsSync: 0,
          chatsCount: requestChats ? MAX_CHATS : 0, userAgent: client,
        });
      } catch (error) {
        if (saved && error.code === 'MAX_REQUEST_REJECTED') throw expiredSession();
        throw error;
      }
      const contact = data.profile?.contact;
      const id = providerId(contact?.id);
      if (!id) throw new MaxTransportError('MAX_PROFILE_UNAVAILABLE', 'MAX не подтвердил аккаунт.');

      const replacementToken = sessionToken(data.token ?? data.tokenAttrs?.LOGIN?.token);
      const session = { token: replacementToken || token, device };
      if (replacementToken) await onSession?.(session);
      if (connection.signal.aborted) throw unavailable();

      const syncing = requestChats && maySync();
      const sync = createDialogSync(connection, id, onConversation, maySync, media);
      if (syncing) void (async () => {
        await sync.initial(data, buffered);
        while (buffered.length && !connection.signal.aborted) await sync.event(...buffered.shift());
        buffered = [];
        receive = sync.event;
      })().catch(() => connection.stop('sync_stop'));
      return { account: { id, name: person(contact) || 'MAX' }, session, closed: connection.closed, syncing,
        sendMessage: sendThroughMax(connection, sync, media) };
    } catch (error) {
      const failure = error instanceof MaxTransportError ? error : unavailable();
      connection?.stop('local_abort');
      if (connection && !failure.closeCause) failure.closeCause = await connection.closed;
      throw failure;
    }
  };
}

export const connectMax = createMaxTransport();
