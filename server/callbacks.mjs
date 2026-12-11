import { createHash, randomUUID } from 'node:crypto';
import { RequestError } from './orders.mjs';
import { RateLimitError } from './request-limits.mjs';

const minute = 60_000;
const hour = 60 * minute;
const consentVersion = '2026-12-01';

function callbackPhone(value) {
  const input = typeof value === 'string' ? value.trim() : '';
  if (/^\+?[\d().\u00a0 -]{8,48}$/u.test(input)) {
    const digits = input.replace(/\D/g, '');
    if (!input.startsWith('+')) {
      if (digits.length === 10) return `+7${digits}`;
      if (/^[78]\d{10}$/.test(digits)) return `+7${digits.slice(1)}`;
    } else if (/^[1-9]\d{7,14}$/.test(digits) && (!digits.startsWith('7') || digits.length === 11)) {
      return `+${digits}`;
    }
  }
  throw new RequestError(400, 'Укажите телефон в формате +7 или с международным кодом.');
}

export function createCallbacks(db, { recipient, deliver, hostname = 'localhost', clock = Date.now }) {
  const mailbox = recipient?.trim();
  if (mailbox && !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/u.test(mailbox)) {
    throw new Error('Set CRM_CALLBACK_EMAIL to one email address');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS callback_requests (
      id TEXT PRIMARY KEY,
      phone TEXT NOT NULL,
      name TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL,
      sent_at INTEGER,
      handled_at INTEGER,
      consent_version TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS callback_requests_phone ON callback_requests (phone, sent_at);
    CREATE INDEX IF NOT EXISTS callback_requests_source ON callback_requests (source_hash, created_at);
    CREATE INDEX IF NOT EXISTS callback_requests_created ON callback_requests (created_at);
    CREATE INDEX IF NOT EXISTS callback_requests_pending ON callback_requests (next_attempt_at, created_at) WHERE sent_at IS NULL;
    CREATE INDEX IF NOT EXISTS callback_requests_sent ON callback_requests (sent_at) WHERE sent_at IS NOT NULL;
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(callback_requests)').all().map(({ name }) => name);
    if (!columns.includes('handled_at')) {
      db.exec('ALTER TABLE callback_requests ADD COLUMN handled_at INTEGER');
    }
    if (!columns.includes('consent_version')) {
      db.exec('ALTER TABLE callback_requests ADD COLUMN consent_version TEXT');
    }
    db.exec('CREATE INDEX IF NOT EXISTS callback_requests_inbox ON callback_requests (created_at) WHERE handled_at IS NULL; COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const duplicateWindow = '((sent_at IS NULL AND handled_at IS NULL) OR sent_at >= $recent OR handled_at >= $recent)';
  const findRecent = db.prepare(`SELECT 1 FROM callback_requests WHERE phone = $phone AND ${duplicateWindow} LIMIT 1`);
  const insert = db.prepare(`
    INSERT INTO callback_requests (id, phone, name, source_hash, created_at, next_attempt_at, consent_version)
    SELECT $id, $phone, $name, $source, $now, $now, $consentVersion
    WHERE NOT EXISTS (SELECT 1 FROM callback_requests WHERE phone = $phone AND ${duplicateWindow})
      AND (SELECT COUNT(*) FROM callback_requests WHERE source_hash = $source AND created_at > $hourAgo) < 5
      AND (SELECT COUNT(*) FROM callback_requests WHERE created_at > $hourAgo) < 100
  `);
  const recentBySource = db.prepare(`SELECT count(*) AS count, min(created_at) AS first
    FROM callback_requests WHERE source_hash = ? AND created_at > ?`);
  const recentOverall = db.prepare(`SELECT count(*) AS count, min(created_at) AS first
    FROM callback_requests WHERE created_at > ?`);
  const inbox = db.prepare(`SELECT id, phone, name, created_at AS createdAt
    FROM callback_requests WHERE handled_at IS NULL ORDER BY created_at, id LIMIT 100`);
  const complete = db.prepare('UPDATE callback_requests SET handled_at = COALESCE(handled_at, ?) WHERE id = ?');
  const prune = db.prepare(`DELETE FROM callback_requests WHERE handled_at < $cutoff
    AND (sent_at < $cutoff OR (sent_at IS NULL AND $withoutMail = 1))`);
  const claim = db.prepare(`
    UPDATE callback_requests SET next_attempt_at = ?, attempts = attempts + 1
    WHERE id = (SELECT id FROM callback_requests WHERE sent_at IS NULL AND next_attempt_at <= ?
      ORDER BY next_attempt_at, created_at LIMIT 1)
    RETURNING id, name, phone, attempts
  `);
  const markSent = db.prepare('UPDATE callback_requests SET sent_at = ? WHERE id = ? AND attempts = ?');
  const retry = db.prepare('UPDATE callback_requests SET next_attempt_at = ? WHERE id = ? AND attempts = ?');

  function accept(body, address) {
    const phone = callbackPhone(body?.phone);
    const name = body.name === undefined ? '' : body.name;
    if (typeof name !== 'string' || name.length > 80 || /[\p{Cc}\p{Cf}]/u.test(name)) {
      throw new RequestError(400, 'Имя должно быть одной строкой длиной до 80 символов.');
    }
    if (body.consentVersion !== consentVersion) {
      throw new RequestError(400, 'Подтвердите согласие на обработку персональных данных.', 'CALLBACK_CONSENT_REQUIRED');
    }
    const now = clock();
    const recent = now - 15 * minute;
    const source = createHash('sha256').update(address).digest('hex');
    const result = insert.run({ id: randomUUID(), phone, name: name.trim(), source, now, recent, hourAgo: now - hour, consentVersion });
    if (!result.changes && !findRecent.get({ phone, recent })) {
      const { count: sourceCount, first: sourceFirst } = recentBySource.get(source, now - hour);
      const { count: totalCount, first: totalFirst } = recentOverall.get(now - hour);
      const first = Math.max(sourceCount >= 5 ? sourceFirst : now - hour, totalCount >= 100 ? totalFirst : now - hour);
      throw new RateLimitError('Слишком много заявок.', Math.max(1, Math.ceil((first + hour - now) / 1000)));
    }
    return Boolean(result.changes);
  }

  function markHandled(id) {
    if (!complete.run(clock(), id).changes) throw new RequestError(404, 'Заявка не найдена.');
  }

  let sending = false;
  async function deliverPending() {
    if (sending) return;
    prune.run({ cutoff: clock() - 24 * hour, withoutMail: mailbox ? 0 : 1 });
    if (!mailbox || !deliver) return;
    sending = true;
    try {
      for (let count = 0; count < 10; count += 1) {
        const now = clock();
        const row = claim.get(now + 10 * minute, now);
        if (!row) return;
        try {
          await deliver({
            recipient: mailbox,
            subject: 'SOLVE — заявка на обратный звонок',
            text: ['Заявка с сайта SOLVE.', `Телефон: ${row.phone}`, row.name && `Имя: ${row.name}`].filter(Boolean).join('\n'),
            messageId: `<callback-${row.id}@${hostname}>`,
          });
        } catch {
          const retryMinutes = Math.min(60, 2 ** row.attempts);
          retry.run(clock() + retryMinutes * minute, row.id, row.attempts);
          continue;
        }
        markSent.run(clock(), row.id, row.attempts);
      }
    } finally {
      sending = false;
    }
  }

  return { accept, list: () => inbox.all(), markHandled, deliverPending };
}
