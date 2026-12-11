import { randomUUID } from 'node:crypto';
import { wakeNotificationStreams } from './notification-stream.mjs';
import { RequestError, requireText } from './orders.mjs';

export const workspaceNoticeRoute = /^\/notifications(?:\/([a-z\d-]{1,100}))?$/;

export function createAnnouncements(db, { identity, support }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_announcements (
      id TEXT PRIMARY KEY,
      tenant_id TEXT REFERENCES platform_organizations(id),
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL REFERENCES platform_users(id)
    );
    CREATE INDEX IF NOT EXISTS platform_announcements_by_tenant ON platform_announcements (tenant_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS platform_notice_reads (
      scope TEXT NOT NULL,
      notice_id TEXT NOT NULL,
      read_at TEXT NOT NULL,
      PRIMARY KEY (scope, notice_id)
    );
  `);
  const announcements = db.prepare(`SELECT a.id, a.title, a.message, a.tenant_id AS tenantId, o.name AS tenantName, a.created_at AS createdAt
    FROM platform_announcements a LEFT JOIN platform_organizations o ON a.tenant_id = o.id
    ORDER BY a.created_at DESC, a.rowid DESC LIMIT 200`);
  const latestAnnouncement = db.prepare('SELECT id FROM platform_announcements ORDER BY rowid DESC LIMIT 1');
  const publish = db.prepare(`INSERT INTO platform_announcements (id, tenant_id, title, message, created_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?)`);
  const visibleAnnouncements = db.prepare(`
    SELECT 'announcement-' || a.id AS id, 'announcement' AS kind, a.title, a.message, a.created_at AS createdAt, r.read_at AS readAt
    FROM platform_announcements a LEFT JOIN platform_notice_reads r ON r.scope = ? AND r.notice_id = 'announcement-' || a.id
    WHERE a.tenant_id IS NULL OR a.tenant_id = ?
    ORDER BY a.created_at DESC, a.rowid DESC LIMIT 150`);
  const visibleBills = db.prepare(`
    SELECT 'billing-' || n.id AS id, 'billing' AS kind, n.subject AS title, n.message,
      n.created_at AS createdAt, r.read_at AS readAt, b.invoice_id AS invoiceId, d.id AS documentId
    FROM billing_visible_notices n
    JOIN billing_notifications b ON b.id = n.id AND b.tenant_id = n.tenant_id
    LEFT JOIN billing_documents d ON b.kind = 'document_ready' AND d.tenant_id = n.tenant_id
      AND d.id = substr(b.dedup_key, length('document_ready:') + 1) AND d.revoked_at IS NULL
    LEFT JOIN platform_notice_reads r ON r.scope = ? AND r.notice_id = 'billing-' || n.id
    WHERE n.tenant_id = ?
    ORDER BY n.created_at DESC, n.id LIMIT 25`);
  const markRead = db.prepare('INSERT OR IGNORE INTO platform_notice_reads (scope, notice_id, read_at) VALUES (?, ?, ?)');
  const readTime = db.prepare('SELECT read_at AS readAt FROM platform_notice_reads WHERE scope = ? AND notice_id = ?');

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

  function create(input, actorId) {
    const title = requireText(input?.title, 'заголовок объявления', 150);
    const message = requireText(input?.message, 'текст объявления', 4000);
    const tenantId = input?.tenantId == null || input.tenantId === '' ? null : requireText(input.tenantId, 'компанию', 100);
    const tenant = tenantId && identity.organizationById(tenantId);
    if (tenantId && (!tenant || tenant.status === 'archived')) throw new RequestError(404, 'Компания не найдена.');
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const announcement = transact(() => {
      publish.run(id, tenantId, title, message, createdAt, actorId);
      identity.audit(actorId, tenantId, 'announcement.published', { announcementId: id });
      return { id, title, message, tenantId, tenantName: tenant?.name ?? null, createdAt };
    });
    wakeNotificationStreams();
    return announcement;
  }

  function forUser({ tenantId = null, userId, includeBilling = false, includeSupport = true }) {
    const scope = tenantId ? `tenant:${tenantId}:${userId}` : `legacy:${userId}`;
    return {
      list() {
        const notices = visibleAnnouncements.all(scope, tenantId);
        if (includeBilling) notices.push(...visibleBills.all(scope, tenantId));
        if (includeSupport) {
          for (const notice of support?.notices({ tenantId, userId }) ?? []) {
            notices.push({ ...notice, readAt: readTime.get(scope, notice.id)?.readAt ?? null });
          }
        }
        return notices;
      },
      markRead(ids, time) {
        if (ids.length) transact(() => {
          for (const id of ids) markRead.run(scope, id, time);
        });
      },
    };
  }

  return { list: () => announcements.all(), revision: () => latestAnnouncement.get()?.id ?? null, create, forUser };
}
