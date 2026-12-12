import { dashboardSources, dashboardStatuses } from '../shared/dashboard.mjs';
import { RequestError } from './orders.mjs';

const sourceSet = new Set(dashboardSources);
const statusSet = new Set(dashboardStatuses);
const messengerProviders = new Set(['whatsapp', 'telegram', 'max', 'avito']);
const itemIdPattern = /^[A-Za-z0-9_:@.~-]{1,200}$/u;
const providerPattern = /^[a-z0-9][a-z0-9_-]{0,39}$/u;
const invalidItem = () => new RequestError(400, 'Проверьте данные карточки на дашборде.', 'DASHBOARD_INVALID_ITEM');

function summaryText(input, limit) {
  if (input === undefined) return undefined;
  if (typeof input !== 'string' || !input.isWellFormed()) throw invalidItem();
  return input.replace(/\s+/gu, ' ').replace(/[\p{Cc}\p{Bidi_Control}]/gu, '').trim().slice(0, limit).toWellFormed();
}

export function dashboardStatusInput(input) {
  const { source, itemId, status } = input ?? {};
  if (!sourceSet.has(source) || typeof itemId !== 'string' || !itemIdPattern.test(itemId) || itemId === '.' || itemId === '..' ||
      (status !== null && !statusSet.has(status))) throw invalidItem();
  if (status === null) return { source, itemId, status };

  let { provider, sourceCreatedAt } = input;
  if (provider === '') provider = undefined;
  if ((provider !== undefined && (typeof provider !== 'string' || !providerPattern.test(provider))) ||
      (source === 'messenger' && provider !== undefined && !messengerProviders.has(provider))) throw invalidItem();
  if (sourceCreatedAt === '') sourceCreatedAt = undefined;
  if (sourceCreatedAt !== undefined) {
    if (typeof sourceCreatedAt !== 'string' || sourceCreatedAt.length > 40 ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(sourceCreatedAt) ||
        !Number.isFinite(Date.parse(sourceCreatedAt))) throw invalidItem();
    sourceCreatedAt = new Date(sourceCreatedAt).toISOString();
  }
  return { source, itemId, status, provider: source !== 'website_leads' ? provider : undefined,
    title: summaryText(input.title, 160), detail: summaryText(input.detail, 400), sourceCreatedAt };
}

function dashboardItem(row) {
  if (!row) return null;
  const { provider, ...item } = row;
  return { ...item, ...(provider && { provider }) };
}

function ensureDashboardTable(db) {
  const schema = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'branch_dashboard_statuses'");
  const hasCurrentStatuses = (sql) => sql && dashboardStatuses.every((status) => sql.includes(`'${status}'`));
  if (hasCurrentStatuses(schema.get()?.sql)) return;
  const definition = `(
    source TEXT NOT NULL CHECK (source IN ('website_leads', 'telephony', 'messenger')),
    item_id TEXT NOT NULL,
    provider TEXT,
    status TEXT NOT NULL CHECK (status IN (${dashboardStatuses.map((status) => `'${status}'`).join(', ')})),
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    source_created_at TEXT,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    PRIMARY KEY (source, item_id)
  ) STRICT`;

  db.exec('BEGIN IMMEDIATE');
  try {
    const current = schema.get()?.sql;
    if (!current) db.exec(`CREATE TABLE branch_dashboard_statuses ${definition}`);
    else if (!hasCurrentStatuses(current)) db.exec(`
      CREATE TABLE branch_dashboard_statuses_migration ${definition};
      INSERT INTO branch_dashboard_statuses_migration
        (source, item_id, provider, status, title, detail, source_created_at, updated_at, updated_by)
      SELECT source, item_id, provider, CASE status WHEN 'processing' THEN 'in_progress' ELSE status END,
        title, detail, source_created_at, updated_at, updated_by FROM branch_dashboard_statuses;
      DROP TABLE branch_dashboard_statuses;
      ALTER TABLE branch_dashboard_statuses_migration RENAME TO branch_dashboard_statuses;
    `);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function createBranchDashboard(db, { clock = Date.now } = {}) {
  ensureDashboardTable(db);
  const columns = 'source, item_id AS itemId, provider, status, title, detail, source_created_at AS sourceCreatedAt, updated_at AS updatedAt';
  const select = db.prepare(`SELECT ${columns} FROM branch_dashboard_statuses WHERE source = ? AND item_id = ?`);
  const listSource = db.prepare(`SELECT ${columns} FROM branch_dashboard_statuses WHERE source = ?`);
  const remove = db.prepare('DELETE FROM branch_dashboard_statuses WHERE source = ? AND item_id = ?');
  const save = db.prepare(`INSERT INTO branch_dashboard_statuses
    (source, item_id, provider, status, title, detail, source_created_at, updated_at, updated_by)
    VALUES ($source, $itemId, $provider, $status, $title, $detail, $sourceCreatedAt, $updatedAt, $actorId)
    ON CONFLICT (source, item_id) DO UPDATE SET provider = excluded.provider, status = excluded.status, title = excluded.title,
      detail = excluded.detail, source_created_at = excluded.source_created_at, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    RETURNING ${columns}`);

  return {
    get: (source, id) => dashboardItem(select.get(source, id)),
    list(sources) {
      return [...sources].flatMap(source => listSource.all(source)).sort((first, second) =>
        second.updatedAt.localeCompare(first.updatedAt) || first.source.localeCompare(second.source) || first.itemId.localeCompare(second.itemId))
        .map(dashboardItem);
    },
    change({ source, itemId, status, provider, title, detail, sourceCreatedAt }, summary, actorId) {
      if (status === null) {
        remove.run(source, itemId);
        return null;
      }
      const current = select.get(source, itemId);
      const currentProvider = current?.provider ?? summary?.provider ?? provider ?? null;
      if (source === 'messenger' && !messengerProviders.has(currentProvider)) throw invalidItem();
      const values = { source, itemId, status, provider: currentProvider,
        title: title ?? current?.title ?? summaryText(summary?.title ?? '', 160),
        detail: detail ?? current?.detail ?? summaryText(summary?.detail ?? '', 400),
        sourceCreatedAt: current?.sourceCreatedAt ?? summary?.sourceCreatedAt ?? sourceCreatedAt ?? null };
      if (current && Object.keys(values).every(key => values[key] === current[key])) return dashboardItem(current);
      return dashboardItem(save.get({ ...values, actorId, updatedAt: new Date(clock()).toISOString() }));
    },
  };
}
