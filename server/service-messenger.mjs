import { createHash } from 'node:crypto';
import { maxMediaPreviewUrl, maxMediaStreamUrl } from './max-messenger-media.mjs';
import { RequestError, requireText } from './orders.mjs';

function maxIdentifier(value) {
  const identifier = typeof value === 'string' ? value.trim() : '';
  return identifier.length <= 160 && !/[\u0000-\u001f]/u.test(identifier) ? identifier : '';
}

function maxKey(...parts) {
  return 'max:' + createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export function maxAccountConnectionId(accountId) {
  return maxKey('account', accountId);
}

export function maxAttachmentName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && name.length <= 200 && !/[\p{Cc}\u202a-\u202e\u2066-\u2069/\\]/u.test(name)
    && name !== '.' && name !== '..' ? name : '';
}

export function maxAttachmentType(value) {
  if (value === undefined || value === null || value === '') return 'application/octet-stream';
  return typeof value === 'string' && value.length <= 128
    && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(value) ? value.toLowerCase() : '';
}

function maxAttachment(value, includeVideoStream = true) {
  if (!value) return null;
  const name = maxAttachmentName(value.name);
  const type = maxAttachmentType(value.type);
  if (!name || !type || !Number.isSafeInteger(value.size) || value.size < 0) return null;
  const kind = value.kind === 'photo' || value.kind === 'video' ? value.kind : undefined;
  const previewUrl = maxMediaPreviewUrl(value.previewUrl, kind);
  const streamUrl = kind === 'video' && includeVideoStream ? maxMediaStreamUrl(value.streamUrl) : undefined;
  return { name, size: value.size, type, ...(kind && { kind }), ...(previewUrl && { previewUrl }), ...(streamUrl && { streamUrl }) };
}

function storedMaxAttachment(value, includeVideoStream) {
  if (!value) return null;
  try {
    return maxAttachment(JSON.parse(value), includeVideoStream);
  } catch {
    return null;
  }
}

function maxPhone(value) {
  const phone = typeof value === 'string' ? value.trim() : '';
  if (!phone || phone.length > 40 || !/^\+?[\d\s()-]+$/.test(phone)) return undefined;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15 ? (phone.startsWith('+') ? '+' : '') + digits : undefined;
}

function maxExternalPeerId(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value) || BigInt(value) > (1n << 64n) - 1n) return undefined;
  return value;
}

function normalizedNoticeText(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
}

export function normalizeMaxMessage(message) {
  const id = maxIdentifier(message?.id);
  const instant = typeof message?.createdAt === 'string' && message.createdAt.length <= 40
    ? Date.parse(message.createdAt) : NaN;
  if (!id || !Number.isFinite(instant) || typeof message.text !== 'string'
      || !['incoming', 'outgoing'].includes(message.direction)) return null;
  const attachment = maxAttachment(message.attachment);
  return { id, text: message.text.slice(0, 8000), direction: message.direction,
    createdAt: new Date(instant).toISOString(), ...(attachment && { attachment }) };
}

export function normalizeMaxConversation(value) {
  const id = maxIdentifier(value?.id);
  if (!id) return null;
  const messages = [];
  for (const message of Array.isArray(value.messages) ? value.messages.slice(-200) : []) {
    const normalized = normalizeMaxMessage(message);
    if (normalized) messages.push(normalized);
  }
  const name = typeof value.name === 'string' ? value.name.slice(0, 240).trim() : '';
  const canSend = typeof value.canSend === 'boolean' ? Number(value.canSend) : null;
  const phone = value.phone === null ? null : maxPhone(value.phone);
  const notificationName = value.notificationName === null ? null : normalizedNoticeText(value.notificationName).slice(0, 160) || undefined;
  const externalPeerId = maxExternalPeerId(value.externalPeerId);
  const peerReadAt = externalPeerId && Number.isSafeInteger(value.peerReadAt) && value.peerReadAt > 0 && value.peerReadAt <= 8.64e15
    ? new Date(value.peerReadAt).toISOString() : undefined;
  return { id, name, messages, phone, canSend, externalPeerId,
    notificationName, readThrough: maxIdentifier(value.readThrough), peerReadAt };
}

function maxMessageRow(row) {
  if (!row) return null;
  const { attachment, deliveryStatus, ...message } = row;
  const media = storedMaxAttachment(attachment);
  return { ...message, ...(deliveryStatus && { deliveryStatus }), ...(media && { attachment: media }) };
}

export function createServiceMessenger(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_messenger_connections (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
    );
    CREATE TABLE IF NOT EXISTS service_messenger_conversations (
      id TEXT PRIMARY KEY, connection_id TEXT NOT NULL REFERENCES service_messenger_connections(id),
      name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      read_through INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS service_messenger_conversation_connection
      ON service_messenger_conversations (connection_id);
    CREATE TABLE IF NOT EXISTS service_messenger_messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT NOT NULL REFERENCES service_messenger_conversations(id),
      id TEXT NOT NULL, text TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('incoming', 'outgoing')),
      created_at TEXT NOT NULL, UNIQUE (conversation_id, id)
    );
    CREATE INDEX IF NOT EXISTS service_messenger_conversation_sequence
      ON service_messenger_messages (conversation_id, seq);
    CREATE INDEX IF NOT EXISTS service_messenger_incoming_sequence
      ON service_messenger_messages (conversation_id, seq) WHERE direction = 'incoming';
    CREATE INDEX IF NOT EXISTS service_messenger_conversation_time
      ON service_messenger_messages (conversation_id, created_at, id);
    CREATE TABLE IF NOT EXISTS service_messenger_provider_reads (
      conversation_id TEXT PRIMARY KEY REFERENCES service_messenger_conversations(id),
      created_at TEXT NOT NULL, message_id TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_messenger_recipient_notices (
      recipient_id TEXT NOT NULL,
      message_seq INTEGER NOT NULL REFERENCES service_messenger_messages(seq),
      PRIMARY KEY (recipient_id, message_seq)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS service_messenger_broadcast_notices (
      message_seq INTEGER PRIMARY KEY REFERENCES service_messenger_messages(seq)
    );
    CREATE TABLE IF NOT EXISTS service_messenger_notification_reads (
      user_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL REFERENCES service_messenger_conversations(id),
      read_through INTEGER NOT NULL,
      PRIMARY KEY (user_id, conversation_id)
    ) WITHOUT ROWID;
  `);
  const conversationColumns = new Set(db.prepare('PRAGMA table_info(service_messenger_conversations)').all()
    .map(({ name }) => name));
  if (!conversationColumns.has('max_chat_id')) {
    db.exec('ALTER TABLE service_messenger_conversations ADD COLUMN max_chat_id TEXT');
  }
  if (!conversationColumns.has('contact_phone')) {
    db.exec('ALTER TABLE service_messenger_conversations ADD COLUMN contact_phone TEXT');
  }
  if (!conversationColumns.has('max_can_send')) {
    db.exec('ALTER TABLE service_messenger_conversations ADD COLUMN max_can_send INTEGER CHECK (max_can_send IN (0, 1))');
  }
  if (!conversationColumns.has('max_peer_id')) {
    db.exec('ALTER TABLE service_messenger_conversations ADD COLUMN max_peer_id TEXT');
  }
  if (!conversationColumns.has('max_peer_read_at')) {
    db.exec('ALTER TABLE service_messenger_conversations ADD COLUMN max_peer_read_at TEXT');
  }
  if (!conversationColumns.has('max_notification_name')) {
    db.exec('ALTER TABLE service_messenger_conversations ADD COLUMN max_notification_name TEXT');
  }
  if (!conversationColumns.has('max_media_revision')) {
    db.exec('ALTER TABLE service_messenger_conversations ADD COLUMN max_media_revision INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(service_messenger_messages)').all().some(({ name }) => name === 'attachment')) {
    db.exec('ALTER TABLE service_messenger_messages ADD COLUMN attachment TEXT');
  }
  const maxSendConnections = new Map();

  const activeConnections = db.prepare(`
    SELECT id, provider, name FROM service_messenger_connections WHERE active = 1 ORDER BY name, id
  `);
  const activeConversation = db.prepare(`
    SELECT c.id, p.provider FROM service_messenger_conversations c
    JOIN service_messenger_connections p ON p.id = c.connection_id AND p.active = 1
    WHERE c.id = ?
  `);
  const maxDeliveryStatus = (message) => `CASE WHEN ${message}.direction = 'outgoing'
    THEN CASE WHEN ${message}.created_at <= c.max_peer_read_at THEN 'read' ELSE 'sent' END END`;
  const conversationSelect = `
    SELECT c.id, p.provider, c.name, c.contact_phone AS phone, c.max_can_send AS maxCanSend, c.max_peer_id AS maxPeerId,
      c.max_notification_name AS notificationName, c.max_peer_read_at AS deliveryUpdatedAt,
      c.max_media_revision AS mediaRevision,
      CASE WHEN p.provider = 'max' THEN ${maxDeliveryStatus('last')} END AS lastMessageDeliveryStatus,
      c.connection_id AS connectionId, coalesce(nullif(substr(last.text, 1, 200), ''),
        json_extract(last.attachment, '$.name'), '') AS preview,
      last.created_at AS lastMessageAt, coalesce(last.created_at, c.created_at) AS updatedAt, (
        SELECT count(*) FROM service_messenger_messages m
        WHERE m.conversation_id = c.id AND m.direction = 'incoming' AND m.seq > c.read_through
          AND (r.created_at IS NULL OR (m.created_at, m.id) > (r.created_at, r.message_id))
      ) AS unread
    FROM service_messenger_conversations c
    JOIN service_messenger_connections p ON p.id = c.connection_id AND p.active = 1
    LEFT JOIN service_messenger_provider_reads r ON r.conversation_id = c.id
    LEFT JOIN service_messenger_messages last ON last.seq = CASE WHEN p.provider = 'max' THEN (
      SELECT m.seq FROM service_messenger_messages m WHERE m.conversation_id = c.id
      ORDER BY m.created_at DESC, m.id DESC LIMIT 1
    ) ELSE (
      SELECT max(m.seq) FROM service_messenger_messages m WHERE m.conversation_id = c.id
    ) END
  `;
  const conversations = db.prepare(`${conversationSelect} ORDER BY updatedAt DESC, c.id`);
  const contactConversation = db.prepare(`${conversationSelect} WHERE c.id = ?`);
  const history = db.prepare(`
    SELECT id, text, direction, created_at AS createdAt
    FROM service_messenger_messages WHERE conversation_id = ? ORDER BY seq
  `);
  const maxHistory = db.prepare(`
    SELECT m.id, m.text, m.direction, m.created_at AS createdAt, m.attachment,
      ${maxDeliveryStatus('m')} AS deliveryStatus
    FROM service_messenger_messages m JOIN service_messenger_conversations c ON c.id = m.conversation_id
    WHERE m.conversation_id = ? ORDER BY m.created_at, m.id
  `);
  const maxSendTarget = db.prepare(`
    SELECT c.max_chat_id AS conversationId FROM service_messenger_conversations c
    JOIN service_messenger_connections p ON p.id = c.connection_id AND p.active = 1 AND p.provider = 'max'
    WHERE c.id = ? AND c.connection_id = ? AND c.max_can_send = 1 AND c.max_chat_id IS NOT NULL
  `);
  const maxMessage = db.prepare(`
    SELECT m.id, m.text, m.direction, m.created_at AS createdAt, m.attachment,
      ${maxDeliveryStatus('m')} AS deliveryStatus
    FROM service_messenger_messages m JOIN service_messenger_conversations c ON c.id = m.conversation_id
    WHERE m.conversation_id = ? AND m.id = ?
  `);
  const broadcastNotice = db.prepare(`
    INSERT OR IGNORE INTO service_messenger_broadcast_notices (message_seq)
    SELECT seq FROM service_messenger_messages WHERE conversation_id = ? AND id = ?
  `);
  const unreadNoticesFor = db.prepare(`
    WITH notices AS (
      SELECT c.id, count(*) AS unread, max(m.seq) AS cursor
      FROM service_messenger_conversations c
      JOIN service_messenger_connections p ON p.id = c.connection_id AND p.active = 1
      LEFT JOIN service_messenger_notification_reads r ON r.conversation_id = c.id AND r.user_id = $userId
      JOIN service_messenger_messages m ON m.conversation_id = c.id AND m.direction = 'incoming'
        AND m.seq > coalesce(r.read_through, 0)
      LEFT JOIN service_messenger_broadcast_notices b ON b.message_seq = m.seq
      LEFT JOIN service_messenger_recipient_notices n ON n.message_seq = m.seq AND n.recipient_id = $userId
      WHERE (b.message_seq IS NOT NULL AND m.seq > c.read_through)
        OR (b.message_seq IS NULL AND n.message_seq IS NOT NULL)
      GROUP BY c.id
    )
    SELECT n.id, n.unread, n.cursor, m.text, m.attachment
    FROM notices n JOIN service_messenger_messages m ON m.seq = n.cursor AND m.conversation_id = n.id
  `);
  const setNotificationRead = db.prepare(`
    INSERT INTO service_messenger_notification_reads (user_id, conversation_id, read_through)
    SELECT ?, conversation_id, seq FROM service_messenger_messages WHERE conversation_id = ? AND id = ?
    ON CONFLICT (user_id, conversation_id) DO UPDATE SET read_through = max(read_through, excluded.read_through)
  `);
  const clearRecipientNotices = db.prepare(`
    DELETE FROM service_messenger_recipient_notices
    WHERE recipient_id = ? AND message_seq IN (
      SELECT seq FROM service_messenger_messages
      WHERE conversation_id = ? AND seq <= (SELECT seq FROM service_messenger_messages WHERE conversation_id = ? AND id = ?)
    )
  `);
  const maxIngestionCursor = db.prepare(`
    SELECT id FROM service_messenger_messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT 1
  `);
  const setRead = db.prepare(`
    WITH visible AS (
      SELECT seq FROM service_messenger_messages WHERE conversation_id = ? AND id = ?
    )
    UPDATE service_messenger_conversations SET read_through = max(read_through, (SELECT seq FROM visible))
    WHERE id = ? AND EXISTS (SELECT 1 FROM visible)
  `);
  const countUnread = db.prepare(`
    SELECT count(*) AS unread FROM service_messenger_messages m
    JOIN service_messenger_conversations c ON c.id = m.conversation_id AND m.seq > c.read_through
    JOIN service_messenger_connections p ON p.id = c.connection_id AND p.active = 1
    LEFT JOIN service_messenger_provider_reads r ON r.conversation_id = m.conversation_id
    WHERE m.direction = 'incoming'
      AND (r.created_at IS NULL OR (m.created_at, m.id) > (r.created_at, r.message_id))
  `);
  const saveMaxConnection = db.prepare(`
    INSERT INTO service_messenger_connections (id, provider, name, active) VALUES (?, 'max', ?, 1)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, active = 1
  `);
  const deactivateMaxConnection = db.prepare(`
    UPDATE service_messenger_connections SET active = 0 WHERE provider = 'max' AND id = ?
  `);
  const saveMaxConversation = db.prepare(`
    INSERT INTO service_messenger_conversations
      (id, connection_id, name, max_chat_id, contact_phone, max_can_send, max_peer_id, max_notification_name, max_peer_read_at)
      VALUES ($id, $connection, $name, $chatId, $phone, $canSend, $peerId, $notificationName, $peerReadAt)
    ON CONFLICT(id) DO UPDATE SET name = CASE
        WHEN excluded.name IN ('Диалог MAX', 'Чат ' || excluded.max_chat_id)
          AND NOT ($hasPeerId AND max_peer_id IS NOT NULL AND excluded.max_peer_id IS NOT max_peer_id)
        THEN name ELSE excluded.name END,
      max_chat_id = excluded.max_chat_id,
      contact_phone = CASE WHEN $hasPhone THEN excluded.contact_phone ELSE contact_phone END,
      max_can_send = coalesce(excluded.max_can_send, max_can_send),
      max_peer_id = CASE WHEN $hasPeerId THEN excluded.max_peer_id ELSE max_peer_id END,
      max_peer_read_at = CASE
        WHEN $hasPeerId AND excluded.max_peer_id IS NOT max_peer_id THEN excluded.max_peer_read_at
        WHEN excluded.max_peer_read_at > coalesce(max_peer_read_at, '') THEN excluded.max_peer_read_at
        ELSE max_peer_read_at END,
      max_notification_name = CASE
        WHEN $hasNotificationName THEN excluded.max_notification_name
        WHEN $hasPeerId AND excluded.max_peer_id IS NOT max_peer_id THEN NULL
        ELSE max_notification_name END
  `);
  const addMaxMessage = db.prepare(`
    INSERT INTO service_messenger_messages (conversation_id, id, text, direction, created_at, attachment)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (conversation_id, id) DO UPDATE
    SET attachment = json_patch(coalesce(service_messenger_messages.attachment, '{}'), excluded.attachment)
    WHERE excluded.attachment IS NOT NULL AND (
      service_messenger_messages.attachment IS NULL OR
      (json_extract(excluded.attachment, '$.previewUrl') IS NOT NULL AND
        json_extract(excluded.attachment, '$.previewUrl') IS NOT json_extract(service_messenger_messages.attachment, '$.previewUrl')) OR
      (json_extract(excluded.attachment, '$.streamUrl') IS NOT NULL AND
        json_extract(excluded.attachment, '$.streamUrl') IS NOT json_extract(service_messenger_messages.attachment, '$.streamUrl')) OR
      (json_extract(excluded.attachment, '$.kind') IS NOT NULL
        AND json_extract(service_messenger_messages.attachment, '$.kind') IS NULL)
    )
  `);
  const bumpMaxMediaRevision = db.prepare(`
    UPDATE service_messenger_conversations SET max_media_revision = max_media_revision + 1 WHERE id = ?
  `);
  const recordMaxProviderRead = db.prepare(`
    INSERT INTO service_messenger_provider_reads (conversation_id, created_at, message_id)
    SELECT conversation_id, created_at, id FROM service_messenger_messages WHERE conversation_id = ? AND id = ?
    ON CONFLICT (conversation_id) DO UPDATE SET created_at = excluded.created_at, message_id = excluded.message_id
    WHERE (excluded.created_at, excluded.message_id) > (created_at, message_id)
  `);

  function requireConversation(id) {
    const conversation = activeConversation.get(id);
    if (!conversation) throw new RequestError(404, 'Переписка не найдена.');
    return conversation;
  }

  function storeMaxMessage(conversationId, message) {
    const { attachment } = message;
    const stored = addMaxMessage.run(conversationId, message.id, message.text, message.direction, message.createdAt,
      attachment ? JSON.stringify(attachment) : null);
    if (stored.changes && (attachment?.previewUrl || attachment?.streamUrl)) bumpMaxMediaRevision.run(conversationId);
  }

  function conversationEntry({ id, provider, name, phone, maxPeerId, preview, updatedAt, lastMessageAt, unread,
    maxCanSend, connectionId, lastMessageDeliveryStatus, deliveryUpdatedAt, mediaRevision }, readOnly) {
    const hasMaxAccount = provider === 'max' && connectionId.startsWith('max:');
    let sendAvailability;
    if (hasMaxAccount && (readOnly || maxCanSend === 0)) sendAvailability = 'read_only';
    else if (hasMaxAccount && maxCanSend === 1) sendAvailability = maxSendConnections.get(connectionId) ?? 'reconnecting';
    const canSend = sendAvailability === 'ready';
    return { id, provider, name, preview, updatedAt, unread, ...(phone && { phone }),
      ...(hasMaxAccount && { connectionId }),
      ...(lastMessageAt && { lastMessageAt }),
      ...(mediaRevision && { mediaRevision }),
      ...(lastMessageDeliveryStatus && { lastMessageDeliveryStatus }),
      ...(deliveryUpdatedAt && { deliveryUpdatedAt }),
      ...(provider === 'max' && maxPeerId && { externalPeerId: maxPeerId }),
      ...(sendAvailability && { sendAvailability }), ...(canSend && { canSend: true }) };
  }

  return {
    inbox({ readOnly = false, userId } = {}) {
      const notificationCounts = userId ? new Map(unreadNoticesFor.all({ userId }).map((notice) => [notice.id, notice])) : null;
      const entries = conversations.all().map((row) => {
        const notice = notificationCounts?.get(row.id);
        const attachment = storedMaxAttachment(notice?.attachment, false);
        return {
          ...conversationEntry(row, readOnly),
          ...(notificationCounts && {
            notificationUnread: notice?.unread ?? 0,
            notificationCursor: notice?.cursor ?? null,
            notificationPreview: (normalizedNoticeText(notice?.text) || normalizedNoticeText(attachment?.name)).slice(0, 200),
            ...(attachment?.kind && { notificationAttachment: attachment }),
            ...(notice && row.notificationName && { notificationName: row.notificationName }),
          }),
        };
      });
      return {
        connections: activeConnections.all(),
        unread: entries.reduce((sum, entry) => sum + entry.unread, 0),
        ...(notificationCounts && { notificationUnread: entries.reduce((sum, entry) => sum + entry.notificationUnread, 0) }),
        conversations: entries,
      };
    },
    getContactConversation(id, { readOnly = false } = {}) {
      const row = typeof id === 'string' && contactConversation.get(id);
      return row ? conversationEntry(row, readOnly) : null;
    },
    messages(id) {
      if (requireConversation(id).provider === 'max') {
        return { messages: maxHistory.all(id).map(maxMessageRow), readThrough: maxIngestionCursor.get(id)?.id ?? null };
      }
      return { messages: history.all(id) };
    },
    markRead(id, through, userId) {
      requireConversation(id);
      const visibleId = requireText(through, 'последнее прочитанное сообщение', 200);
      if (!setRead.run(id, visibleId, id).changes) {
        throw new RequestError(404, 'Сообщение не найдено в этой переписке.');
      }
      if (userId) {
        setNotificationRead.run(userId, id, visibleId);
        clearRecipientNotices.run(userId, id, id, visibleId);
      }
      return countUnread.get();
    },
    connectMaxAccount(account) {
      saveMaxConnection.run(maxAccountConnectionId(account.id), account.name);
    },
    disconnectMaxAccount(accountId) {
      const connection = maxAccountConnectionId(accountId);
      deactivateMaxConnection.run(connection);
      maxSendConnections.delete(connection);
    },
    setMaxSendAvailable(accountId, available = true) {
      const connection = maxAccountConnectionId(accountId);
      if (available) maxSendConnections.set(connection, 'ready');
      else maxSendConnections.delete(connection);
    },
    setMaxSendUnavailable(accountId) {
      maxSendConnections.set(maxAccountConnectionId(accountId), 'unavailable');
    },
    maxSendTarget(accountId, id) {
      return maxSendTarget.get(id, maxAccountConnectionId(accountId))?.conversationId ?? null;
    },
    maxMessage(id, messageId) {
      return maxMessageRow(maxMessage.get(id, messageId));
    },
    recordMaxSentMessage(id, message) {
      storeMaxMessage(id, message);
    },
    ingestMaxConversation(accountId, conversation, { incomingEventId } = {}) {
      const connection = maxAccountConnectionId(accountId);
      const conversationId = maxKey('conversation', accountId, conversation.id);
      const peerId = maxExternalPeerId(conversation.externalPeerId);
      saveMaxConversation.run({ id: conversationId, connection, name: conversation.name || 'Диалог MAX',
        chatId: conversation.id, phone: conversation.phone ?? null, canSend: conversation.canSend, peerId: peerId ?? null,
        peerReadAt: peerId ? conversation.peerReadAt ?? null : null,
        notificationName: conversation.notificationName ?? null, hasPhone: Number(conversation.phone !== undefined),
        hasPeerId: Number(peerId !== undefined), hasNotificationName: Number(conversation.notificationName !== undefined) });
      for (const message of conversation.messages) {
        const newNotice = message.direction === 'incoming' && message.id === incomingEventId &&
          !maxMessage.get(conversationId, message.id);
        storeMaxMessage(conversationId, message);
        if (newNotice) broadcastNotice.run(conversationId, message.id);
      }
      if (conversation.readThrough) recordMaxProviderRead.run(conversationId, conversation.readThrough);
    },
  };
}
