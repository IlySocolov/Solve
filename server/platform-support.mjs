import { createHash, randomUUID } from 'node:crypto';
import { supportAttachmentLimits } from '../shared/support-attachments.mjs';
import { wakeNotificationStreams } from './notification-stream.mjs';
import { RequestError } from './orders.mjs';
import { RateLimitError } from './request-limits.mjs';

const CASE_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const READ_ROLES = ['owner', 'support', 'viewer'];
const SUPPORT_ROLES = ['owner', 'support'];
const ROUTE = /^support(?:\/([A-Za-z\d-]{1,100})(?:\/(?:(grant|diagnostics|messages|read)|attachments\/([A-Za-z\d-]{1,100})))?)?\/?$/;
const MINUTE = 60_000;
const MAX_FILE_BASE64 = 4 * Math.ceil(supportAttachmentLimits.fileBytes / 3);
const MAX_MESSAGE_JSON = 4 * Math.ceil(supportAttachmentLimits.totalBytes / 3) + 32 * 1024;
const FILE_TYPE = /^[a-z\d!#$&^_.+-]+\/[a-z\d!#$&^_.+-]+$/i;

function inputText(input, key, length, required = true) {
  if (!input || typeof input[key] !== 'string') throw new RequestError(400, 'Заполните поля обращения.');
  const text = input[key].trim();
  if ((required && !text) || text.length > length || text.includes('\0')) throw new RequestError(400, 'Проверьте длину текста в обращении.');
  return text;
}

export function supportBodyLimit(tail, { allowCreate = true } = {}) {
  const route = ROUTE.exec(tail);
  if (route && ((!route[1] && allowCreate) || route[2] === 'messages')) return MAX_MESSAGE_JSON;
}

export function sendSupportAttachment(response, file) {
  const unicode = encodeURIComponent(file.name).replace(/[!'()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16)}`);
  const ascii = file.name.replace(/[^\w.-]/g, '_');
  response.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${unicode}`,
    'Content-Length': file.content.length,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(file.content);
}

function parseMessage(body) {
  const input = body?.attachments ?? [];
  if (!Array.isArray(input) || input.length > supportAttachmentLimits.count) {
    throw new RequestError(400, 'К одному сообщению можно приложить до 3 файлов.');
  }
  const message = inputText({ message: body?.message ?? '' }, 'message', 4000, !input.length);
  const requestId = body.requestId == null ? null : inputText(body, 'requestId', 100);
  let total = 0;
  const files = input.map((file) => {
    const name = typeof file?.name === 'string'
      ? file.name.normalize('NFC').toWellFormed().replace(/[\p{Cc}\p{Bidi_Control}\\/]/gu, '_').trim()
      : '';
    if (!name || name === '.' || name === '..' || name.length > 240 || typeof file.base64 !== 'string') {
      throw new RequestError(400, 'Проверьте название и содержимое вложения.');
    }
    if (file.base64.length > MAX_FILE_BASE64) throw new RequestError(413, 'Размер одного файла не должен превышать 5 МБ.');
    const content = Buffer.from(file.base64, 'base64');
    if (content.toString('base64') !== file.base64) throw new RequestError(400, 'Не удалось прочитать содержимое файла.');
    if (content.length > supportAttachmentLimits.fileBytes) throw new RequestError(413, 'Размер одного файла не должен превышать 5 МБ.');
    total += content.length;
    if (total > supportAttachmentLimits.totalBytes) throw new RequestError(413, 'Общий размер вложений не должен превышать 10 МБ.');
    const type = typeof file.type === 'string' && file.type.length <= 120 && FILE_TYPE.test(file.type)
      ? file.type.toLowerCase() : 'application/octet-stream';
    return { name, type, content, size: content.length, hash: createHash('sha256').update(content).digest('hex') };
  });
  return { message, requestId, files };
}

function withFiles(message, files) {
  return files?.length ? { ...message, attachments: files } : message;
}

function initialMessage(row) {
  return { id: `${row.id}-first`, author: 'tenant', message: row.message, createdAt: row.created_at };
}

function checkRetry(message, files, previous, stored) {
  const sameFiles = files.length === stored.length && files.every(({ name, type, hash }, index) => (
    name === stored[index].name && type === stored[index].type && hash === stored[index].hash
  ));
  if (message !== previous || !sameFiles) throw new RequestError(409, 'Это сообщение уже отправлено с другим содержимым.');
}

function requireRole(actor, roles) {
  if (!actor?.id) throw new RequestError(401, 'Войдите в аккаунт.');
  if (!roles.includes(actor.platformRole)) throw new RequestError(403, 'Недостаточно прав для этого действия.');
}

function isOpen(status) {
  return status === 'open' || status === 'in_progress';
}

function caseStore(db, local) {
  const cases = local ? 'platform_local_support_cases' : 'platform_support_cases';
  const messages = local ? 'platform_local_support_messages' : 'platform_support_messages';
  const attachments = local ? 'platform_local_support_attachments' : 'platform_support_attachments';
  const reads = local ? 'platform_local_support_admin_reads' : 'platform_support_admin_reads';
  const organizationRef = local ? '' : 'REFERENCES platform_organizations(id)';
  const userRef = local ? '' : 'REFERENCES platform_users(id)';
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${cases} (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL ${organizationRef},
      created_by TEXT NOT NULL ${userRef},
      topic TEXT NOT NULL,
      message TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL ${userRef},
      grant_until TEXT,
      grant_granted_by TEXT ${userRef},
      grant_revoked_at TEXT,
      open_request_id TEXT
    );
    CREATE INDEX IF NOT EXISTS ${cases}_by_tenant ON ${cases} (tenant_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS ${cases}_by_creator ON ${cases} (tenant_id, created_by, created_at DESC);
    CREATE TABLE IF NOT EXISTS ${messages} (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES ${cases}(id),
      author TEXT NOT NULL CHECK (author IN ('tenant', 'support')),
      author_id TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      request_id TEXT,
      UNIQUE (case_id, author, author_id, request_id)
    );
    CREATE INDEX IF NOT EXISTS ${messages}_by_case ON ${messages} (case_id);
    CREATE TABLE IF NOT EXISTS ${reads} (
      admin_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
      case_id TEXT NOT NULL REFERENCES ${cases}(id) ON DELETE CASCADE,
      message_id TEXT REFERENCES ${messages}(id) ON DELETE SET NULL,
      PRIMARY KEY (admin_id, case_id)
    );
    CREATE TABLE IF NOT EXISTS ${attachments} (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES ${cases}(id),
      message_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      size INTEGER NOT NULL,
      hash TEXT NOT NULL,
      content BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ${attachments}_by_message ON ${attachments} (case_id, message_id);
    INSERT OR IGNORE INTO ${messages} (id, case_id, author, author_id, message, created_at)
      SELECT 'legacy-' || c.id, c.id, 'support', c.updated_by, c.note, c.updated_at FROM ${cases} c
      WHERE c.note <> '' AND NOT EXISTS (SELECT 1 FROM ${messages} m WHERE m.case_id = c.id AND m.author = 'support');
  `);
  if (!db.prepare(`PRAGMA table_info(${cases})`).all().some(({ name }) => name === 'open_request_id')) {
    db.exec(`ALTER TABLE ${cases} ADD COLUMN open_request_id TEXT`);
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${cases}_by_open_request ON ${cases} (tenant_id, created_by, open_request_id)
    WHERE open_request_id IS NOT NULL`);
  return {
    local,
    get: db.prepare(`SELECT * FROM ${cases} WHERE id = ?`),
    getScoped: db.prepare(`SELECT * FROM ${cases} WHERE id = ? AND tenant_id = ? AND (? OR created_by = ?)`),
    listAll: db.prepare(`SELECT * FROM ${cases} ORDER BY status <> 'closed' DESC, updated_at DESC, rowid DESC LIMIT 200`),
    listScoped: db.prepare(`SELECT * FROM ${cases} WHERE tenant_id = ? AND (? OR created_by = ?)
      ORDER BY status <> 'closed' DESC, updated_at DESC, rowid DESC LIMIT 200`),
    revision: db.prepare(`SELECT c.id, c.status, c.updated_at, (SELECT max(rowid) FROM ${messages} WHERE case_id = c.id) AS reply
      FROM ${cases} c WHERE c.tenant_id = ? AND (? OR c.created_by = ?) ORDER BY c.updated_at DESC, c.rowid DESC LIMIT 1`),
    notices: db.prepare(`SELECT c.id, c.status, c.updated_at AS updatedAt, reply.id AS messageId, reply.created_at AS replyAt
      FROM ${cases} c LEFT JOIN ${messages} reply ON reply.rowid = (
        SELECT rowid FROM ${messages} WHERE case_id = c.id AND author = 'support' ORDER BY rowid DESC LIMIT 1
      ) WHERE c.tenant_id = ? AND c.created_by = ? AND (c.status = 'closed' OR reply.id IS NOT NULL)
      ORDER BY CASE WHEN c.status = 'closed' THEN c.updated_at ELSE reply.created_at END DESC, c.rowid DESC LIMIT 50`),
    findActive: db.prepare(`SELECT * FROM ${cases} WHERE tenant_id = ? AND created_by = ? AND status <> 'closed'
      ORDER BY updated_at DESC, rowid DESC LIMIT 1`),
    findByRequest: db.prepare(`SELECT * FROM ${cases} WHERE tenant_id = ? AND created_by = ? AND open_request_id = ?`),
    countRecent: db.prepare(`SELECT count(*) AS count, min(created_at) AS first
      FROM ${cases} WHERE tenant_id = ? AND created_by = ? AND created_at > ?`),
    countOpen: db.prepare(`SELECT count(*) AS count FROM ${cases} WHERE tenant_id = ? AND status <> 'closed'`),
    insert: db.prepare(`INSERT INTO ${cases} (id, tenant_id, created_by, topic, message, created_at, updated_at, updated_by, open_request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    update: db.prepare(`UPDATE ${cases} SET status = ?, note = ?, updated_at = ?, updated_by = ?, grant_revoked_at = ? WHERE id = ?`),
    grant: db.prepare(`UPDATE ${cases} SET grant_until = ?, grant_granted_by = ?, grant_revoked_at = NULL, updated_at = ?, updated_by = ? WHERE id = ?`),
    revoke: db.prepare(`UPDATE ${cases} SET grant_revoked_at = ?, updated_at = ?, updated_by = ? WHERE id = ?`),
    messageRows: db.prepare(`SELECT id, author, message, created_at AS createdAt FROM ${messages} WHERE case_id = ? ORDER BY rowid`),
    tenantMessage: db.prepare(`SELECT id FROM ${messages} WHERE case_id = ? AND id = ? AND author = 'tenant'`),
    unread: db.prepare(`SELECT coalesce(sum((r.case_id IS NULL) + (
        SELECT count(*) FROM ${messages} m WHERE m.case_id = c.id AND m.author = 'tenant'
          AND m.rowid > coalesce(last_read.rowid, 0)
      )), 0) AS count
      FROM ${cases} c LEFT JOIN ${reads} r ON r.case_id = c.id AND r.admin_id = ?
      LEFT JOIN ${messages} last_read ON last_read.id = r.message_id
      WHERE c.status <> 'closed'`),
    markRead: db.prepare(`INSERT INTO ${reads} (admin_id, case_id, message_id) VALUES (?, ?, ?)
      ON CONFLICT (admin_id, case_id) DO UPDATE SET message_id = excluded.message_id
      WHERE coalesce((SELECT rowid FROM ${messages} WHERE id = excluded.message_id), 0)
        > coalesce((SELECT rowid FROM ${messages} WHERE id = ${reads}.message_id), 0)`),
    messageByRequest: db.prepare(`SELECT id, author, message, created_at AS createdAt FROM ${messages}
      WHERE case_id = ? AND author = ? AND author_id = ? AND request_id = ?`),
    insertMessage: db.prepare(`INSERT INTO ${messages} (id, case_id, author, author_id, message, created_at, request_id) VALUES (?, ?, ?, ?, ?, ?, ?)`),
    insertAttachment: db.prepare(`INSERT INTO ${attachments} (id, case_id, message_id, name, type, size, hash, content)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    allAttachments: db.prepare(`SELECT message_id AS messageId, id, name, type, size FROM ${attachments} WHERE case_id = ? ORDER BY rowid`),
    messageAttachments: db.prepare(`SELECT id, name, type, size, hash FROM ${attachments} WHERE case_id = ? AND message_id = ? ORDER BY rowid`),
    download: db.prepare(`SELECT name, content FROM ${attachments} WHERE case_id = ? AND id = ?`),
  };
}

export function createSupport(db, { identity, workspaces, billing, clock = Date.now, onTenantMessage }) {
  const companyCases = caseStore(db, false);
  const localCases = caseStore(db, true);
  let platformVersion = 0;

  function timestamp() {
    return new Date(clock()).toISOString();
  }

  function transact(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function write(operation) {
    let message;
    const result = transact(() => operation((caseId, messageId) => { message = { caseId, messageId }; }));
    platformVersion += 1;
    wakeNotificationStreams();
    if (message && onTenantMessage) {
      void Promise.resolve().then(() => onTenantMessage(message)).catch(() => console.error('Support notification dispatch failed'));
    }
    return result;
  }

  function platformUnread(actor) {
    if (!actor?.id || !READ_ROLES.includes(actor.platformRole)) return undefined;
    return companyCases.unread.get(actor.id).count + localCases.unread.get(actor.id).count;
  }

  function grantActive(row, time = timestamp()) {
    return Boolean(isOpen(row.status) && row.grant_until && !row.grant_revoked_at && row.grant_until > time);
  }

  function dto(row, store = companyCases) {
    return {
      id: row.id, tenantId: store.local ? null : row.tenant_id,
      tenantName: store.local ? 'Локальный автосервис' : identity.organizationById(row.tenant_id)?.name ?? '',
      ...(store.local && { local: true }),
      topic: row.topic, message: row.message, note: row.note, status: row.status, createdBy: row.created_by,
      createdAt: row.created_at, updatedAt: row.updated_at, updatedBy: row.updated_by,
      grantUntil: row.grant_until, grantGrantedBy: row.grant_granted_by, grantRevokedAt: row.grant_revoked_at,
      grantActive: grantActive(row),
    };
  }

  function caseOrFail(row) {
    if (!row) throw new RequestError(404, 'Обращение не найдено.');
    return row;
  }

  function saveFiles(store, caseId, messageId, files) {
    return files.map(({ name, type, size, hash, content }) => {
      const id = randomUUID();
      store.insertAttachment.run(id, caseId, messageId, name, type, size, hash, content);
      return { id, name, type, size };
    });
  }

  function download(store, row, id) {
    const attachment = store.download.get(row.id, id);
    if (!attachment) throw new RequestError(404, 'Вложение не найдено.');
    return { attachment };
  }

  function openCase(store, { tenant, user }, body) {
    const topic = inputText(body, 'topic', 120);
    const { message, requestId, files } = parseMessage(body);
    return write((recordTenantMessage) => {
      const previous = requestId && store.findByRequest.get(tenant.id, user.id, requestId);
      if (previous) {
        if (topic !== previous.topic) throw new RequestError(409, 'Это обращение уже создано с другой темой.');
        checkRetry(message, files, previous.message, store.messageAttachments.all(previous.id, initialMessage(previous).id));
        return { case: dto(previous, store), ...(body.chat === true && { reused: false }) };
      }
      const nowMs = clock();
      const since = new Date(nowMs - 15 * MINUTE).toISOString();
      if (body.chat === true) {
        const active = store.findActive.get(tenant.id, user.id);
        if (active) return { case: dto(active, store), reused: true };
      }
      const recent = store.countRecent.get(tenant.id, user.id, since);
      if (recent.count >= 5) {
        const retryAfter = Math.ceil((Date.parse(recent.first) + 15 * MINUTE - nowMs) / 1000);
        throw new RateLimitError('Слишком много новых обращений.', retryAfter);
      }
      if (store.countOpen.get(tenant.id).count >= 50) throw new RequestError(409, 'Достигнут предел открытых обращений компании.');
      const id = randomUUID();
      const now = timestamp();
      store.insert.run(id, tenant.id, user.id, topic, message, now, now, user.id, requestId);
      saveFiles(store, id, `${id}-first`, files);
      identity.audit(store.local ? null : user.id, store.local ? null : tenant.id, 'support.case_created', { caseId: id });
      if (!store.local) recordTenantMessage(id, `${id}-first`);
      return { case: dto(store.get.get(id), store), ...(body.chat === true && { reused: false }) };
    });
  }

  function changeConsent(id, context, method, body) {
    if (context.role !== 'owner') throw new RequestError(403, 'Разрешение на диагностику выдаёт владелец компании.');
    const { tenant, user } = context;
    return write(() => {
      const row = caseOrFail(companyCases.getScoped.get(id, tenant.id, 1, user.id));
      const now = timestamp();
      if (method === 'DELETE') {
        if (row.grant_until && !row.grant_revoked_at) {
          companyCases.revoke.run(now, now, user.id, id);
          identity.audit(user.id, tenant.id, 'support.diagnostics_revoked', { caseId: id, previousUntil: row.grant_until });
        }
      } else {
        if (!isOpen(row.status)) throw new RequestError(409, 'Предоставить диагностику можно по открытому обращению.');
        if (body != null && (Array.isArray(body) || typeof body !== 'object')) throw new RequestError(400, 'Передайте объект JSON.');
        const minutes = body?.minutes ?? 30;
        if (!Number.isInteger(minutes) || minutes < 15 || minutes > 120) throw new RequestError(400, 'Укажите срок доступа от 15 до 120 минут.');
        const until = new Date(Date.parse(now) + minutes * MINUTE).toISOString();
        companyCases.grant.run(until, user.id, now, user.id, id);
        identity.audit(user.id, tenant.id, 'support.diagnostics_granted', { caseId: id, until, previousUntil: row.grant_until });
      }
      return { case: dto(companyCases.get.get(id)) };
    });
  }

  function withCase(id, operation) {
    const company = companyCases.get.get(id);
    return company ? operation(companyCases, company) : operation(localCases, caseOrFail(localCases.get.get(id)));
  }

  function updateCase(id, actor, body) {
    if (!body || Array.isArray(body) || typeof body !== 'object') throw new RequestError(400, 'Передайте объект JSON.');
    return write(() => withCase(id, (store, row) => {
      const status = body.status ?? row.status;
      if (!CASE_STATUSES.includes(status)) throw new RequestError(400, 'Укажите допустимый статус обращения.');
      const note = body.note === undefined ? row.note : inputText(body, 'note', 4000, false);
      if (status === row.status && note === row.note) return { case: dto(row, store) };
      if (row.status === 'closed') throw new RequestError(409, 'Обращение уже закрыто.');
      const now = timestamp();
      const revokedAt = !isOpen(status) && row.grant_until && !row.grant_revoked_at ? now : row.grant_revoked_at;
      if (note && note !== row.note) store.insertMessage.run(randomUUID(), id, 'support', actor.id, note, now, null);
      store.update.run(status, note, now, actor.id, revokedAt, id);
      identity.audit(actor.id, store.local ? null : row.tenant_id, 'support.case_updated', {
        caseId: id, from: row.status, to: status, noteChanged: note !== row.note,
      });
      if (revokedAt !== row.grant_revoked_at) {
        identity.audit(actor.id, row.tenant_id, 'support.diagnostics_revoked', { caseId: id, previousUntil: row.grant_until, reason: 'case_closed' });
      }
      return { case: dto(store.get.get(id), store) };
    }));
  }

  function diagnostics(id, actor) {
    return transact(() => {
      const row = caseOrFail(companyCases.get.get(id));
      const company = identity.organizationById(row.tenant_id);
      if (!company || company.status === 'archived' || !grantActive(row)) {
        throw new RequestError(403, 'Для просмотра диагностики требуется действующее разрешение владельца компании.');
      }
      const branches = workspaces.branches(row.tenant_id);
      const access = billing.access(row.tenant_id);
      identity.audit(actor.id, row.tenant_id, 'support.diagnostics_read', { caseId: id, grantUntil: row.grant_until });
      return { diagnostics: {
        tenantId: row.tenant_id, tenantName: company.name, organizationStatus: company.status,
        planName: access.planName ?? '', subscriptionStatus: access.status,
        branchCount: branches.length, activeBranchCount: branches.filter(({ status }) => status === 'active').length,
        grantUntil: row.grant_until,
      } };
    });
  }

  function history(store, row) {
    const groups = new Map();
    for (const { messageId, ...metadata } of store.allAttachments.all(row.id)) {
      if (!groups.has(messageId)) groups.set(messageId, []);
      groups.get(messageId).push(metadata);
    }
    return { messages: [initialMessage(row), ...store.messageRows.all(row.id)].map((message) => withFiles(message, groups.get(message.id))) };
  }

  function markRead(id, actor, body) {
    const messageId = inputText(body, 'messageId', 100);
    withCase(id, (store, row) => {
      const first = messageId === initialMessage(row).id;
      if (!first && !store.tenantMessage.get(id, messageId)) throw new RequestError(404, 'Сообщение не найдено.');
      if (store.markRead.run(actor.id, id, first ? null : messageId).changes) wakeNotificationStreams();
    });
    return { supportUnread: platformUnread(actor) };
  }

  function reply(store, row, author, actorId, body, recordTenantMessage) {
    const { message, requestId, files } = parseMessage(body);
    const first = requestId && author === 'tenant' && actorId === row.created_by && requestId === row.open_request_id;
    const previous = first ? initialMessage(row) : requestId && store.messageByRequest.get(row.id, author, actorId, requestId);
    if (previous) {
      const stored = store.messageAttachments.all(row.id, previous.id);
      checkRetry(message, files, previous.message, stored);
      return { message: withFiles(previous, stored.map(({ id, name, type, size }) => ({ id, name, type, size }))), case: dto(row, store) };
    }
    if (row.status === 'closed') throw new RequestError(409, 'Обращение закрыто. Создайте новое обращение.');
    const id = randomUUID();
    const createdAt = timestamp();
    store.insertMessage.run(id, row.id, author, actorId, message, createdAt, requestId);
    const attachments = saveFiles(store, row.id, id, files);
    store.update.run(row.status, author === 'support' && message ? message : row.note, createdAt, actorId, row.grant_revoked_at, row.id);
    recordTenantMessage?.(row.id, id);
    return { message: withFiles({ id, author, message, createdAt }, attachments), case: dto(store.get.get(row.id), store) };
  }

  function platform({ path, method, actor, body }) {
    if (typeof path !== 'string' || !path.startsWith('/api/platform/')) return undefined;
    if (path === '/api/platform/support/unread' && method === 'GET') {
      requireRole(actor, READ_ROLES);
      return { supportUnread: platformUnread(actor) };
    }
    const match = ROUTE.exec(path.slice('/api/platform/'.length));
    if (!match) return undefined;
    const [, id, action, attachmentId] = match;
    if (!id && method === 'GET') {
      requireRole(actor, READ_ROLES);
      const company = companyCases.listAll.all().map((row) => dto(row));
      const local = localCases.listAll.all().map((row) => dto(row, localCases));
      return { cases: company.concat(local).sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed') ||
        b.updatedAt.localeCompare(a.updatedAt)).slice(0, 200) };
    }
    if (id && !action && !attachmentId && method === 'PATCH') {
      requireRole(actor, SUPPORT_ROLES);
      return updateCase(id, actor, body);
    }
    if (id && action === 'diagnostics' && method === 'GET') {
      requireRole(actor, SUPPORT_ROLES);
      return diagnostics(id, actor);
    }
    if (id && action === 'messages' && method === 'GET') {
      requireRole(actor, READ_ROLES);
      return withCase(id, history);
    }
    if (id && action === 'read' && method === 'PATCH') {
      requireRole(actor, READ_ROLES);
      return markRead(id, actor, body);
    }
    if (attachmentId && method === 'GET') {
      requireRole(actor, READ_ROLES);
      return withCase(id, (store, row) => download(store, row, attachmentId));
    }
    if (id && action === 'messages' && method === 'POST') {
      requireRole(actor, SUPPORT_ROLES);
      return write(() => withCase(id, (store, row) => reply(store, row, 'support', actor.id, body)));
    }
    return undefined;
  }

  function tenant({ tail, method, context, body }, store = companyCases) {
    const match = typeof tail === 'string' && ROUTE.exec(tail.replace(/^\//, ''));
    if (!match) return undefined;
    if (!context?.tenant?.id || !context?.user?.id) throw new RequestError(401, 'Войдите в аккаунт компании.');
    const [, id, action, attachmentId] = match;
    const scope = [context.tenant.id, Number(context.role === 'owner'), context.user.id];
    if (!id && method === 'GET') {
      return { cases: store.listScoped.all(...scope).map((row) => dto(row, store)) };
    }
    if (!id && method === 'POST') return openCase(store, context, body);
    if (!store.local && id && action === 'grant' && ['POST', 'DELETE'].includes(method)) return changeConsent(id, context, method, body);
    if (id && action === 'messages' && method === 'GET') return history(store, caseOrFail(store.getScoped.get(id, ...scope)));
    if (attachmentId && method === 'GET') return download(store, caseOrFail(store.getScoped.get(id, ...scope)), attachmentId);
    if (id && action === 'messages' && method === 'POST') {
      return write((recordTenantMessage) => reply(store, caseOrFail(store.getScoped.get(id, ...scope)), 'tenant', context.user.id,
        body, store.local ? undefined : recordTenantMessage));
    }
    return undefined;
  }

  function local({ tail, method, session, body }) {
    return tenant({ tail, method, body, context: { tenant: { id: 'local' }, user: { id: session.account.login } } }, localCases);
  }

  function revision(tenantId, userId, owner = false) {
    const store = tenantId ? companyCases : localCases;
    const latest = store.revision.get(tenantId ?? 'local', Number(owner), userId);
    return latest ? `${latest.id}:${latest.status}:${latest.updated_at}:${latest.reply ?? ''}` : null;
  }

  function notices({ tenantId, userId }) {
    const store = tenantId ? companyCases : localCases;
    return store.notices.all(tenantId ?? 'local', userId).map(({ id, status, updatedAt, messageId, replyAt }) => {
      const closed = status === 'closed';
      return {
        id: `support-${id}-${closed ? 'closed' : messageId}`,
        kind: 'support',
        caseId: id,
        supportMessageId: closed ? null : messageId,
        title: closed ? 'Чат поддержки закрыт' : 'Поддержка ответила',
        message: closed ? 'Переписка доступна в истории.' : 'Ответ доступен в чате поддержки.',
        createdAt: closed ? updatedAt : replyAt,
      };
    });
  }

  return { platform, tenant, local, revision, notices, platformUnread, platformRevision: () => String(platformVersion) };
}
