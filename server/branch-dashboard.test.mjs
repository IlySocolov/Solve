import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createBranchDashboard, dashboardStatusInput } from './branch-dashboard.mjs';

test('Dashboard status overlays persist, retain source identity and respect source visibility', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'solve-dashboard-'));
  const path = join(directory, 'branch.sqlite');
  const createdAt = '2026-12-11T12:15:00.000Z';
  let time = Date.parse(createdAt);
  let db = new DatabaseSync(path);
  context.after(() => {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const open = () => createBranchDashboard(db, { clock: () => time });
  const change = (store, values, resolved, user = 'editor') => store.change(dashboardStatusInput(values), resolved, user);
  const first = open();
  const chat = { source: 'messenger', itemId: 'channel:abc', status: 'new', title: 'Клиент 👩‍🔧', detail: 'Первая\nстрока' };
  const result = change(first, chat, { provider: 'max', sourceCreatedAt: createdAt });
  assert.deepEqual(result, { ...chat, provider: 'max', detail: 'Первая строка', sourceCreatedAt: createdAt, updatedAt: createdAt });
  assert.deepEqual(first.list(['website_leads', 'telephony']), []);
  assert.deepEqual(first.list(['messenger']), [result]);

  db.close();
  db = new DatabaseSync(path);
  const reopened = open();
  assert.deepEqual(reopened.list(['messenger']), [result]);
  time += 60_000;
  const { itemId, source } = chat;
  const moved = change(reopened, { source, itemId, status: 'in_progress' }, undefined, 'manager');
  assert.deepEqual(moved, { ...result, status: 'in_progress', updatedAt: '2026-12-11T12:16:00.000Z' });
  const call = change(reopened, { source: 'telephony', itemId, status: 'closed', sourceCreatedAt: '2026-12-11T15:15:00+03:00' },
    { title: 'Звонок' });
  assert.equal(call.sourceCreatedAt, createdAt);
  assert.deepEqual(reopened.list(['telephony']), [call]);
  assert.equal(change(reopened, { source, itemId, status: null }), null);
  assert.deepEqual(reopened.list(['telephony', 'messenger']), [call]);
});

test('Dashboard validates source, status, identifiers and messenger providers', () => {
  const input = { source: 'messenger', itemId: 'channel:abc', provider: 'max', status: 'new' };
  for (const override of [
    { source: 'inventory' }, { status: 'invalid' }, { status: 'processing' }, { itemId: '../other' }, { provider: 'not-supported' },
    { sourceCreatedAt: 'any time' }, { title: { text: 'not text' } },
  ]) assert.throws(() => dashboardStatusInput({ ...input, ...override }), { code: 'DASHBOARD_INVALID_ITEM' });
  assert.deepEqual(dashboardStatusInput({ ...input, status: null }), { source: input.source, itemId: input.itemId, status: null });
});

test('Dashboard migrates a populated table and accepts both new statuses across store initializations', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE branch_dashboard_statuses (
    source TEXT NOT NULL CHECK (source IN ('website_leads', 'telephony', 'messenger')),
    item_id TEXT NOT NULL,
    provider TEXT,
    status TEXT NOT NULL CHECK (status IN ('new', 'processing', 'in_progress', 'closed')),
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    source_created_at TEXT,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    PRIMARY KEY (source, item_id)
  ) STRICT;`);
  const source = 'messenger';
  const itemId = 'previous-status';
  const sourceCreatedAt = '2026-12-11T12:00:00.000Z';
  const updatedAt = '2026-12-11T12:15:00.000Z';
  const insert = db.prepare(`INSERT INTO branch_dashboard_statuses
    (source, item_id, provider, status, title, detail, source_created_at, updated_at, updated_by)
    VALUES (?, ?, 'telegram', ?, 'Заявка', 'Комментарий', ?, ?, 'employee')`);
  insert.run(source, itemId, 'processing', sourceCreatedAt, updatedAt);
  insert.run(source, 'old-closed', 'closed', sourceCreatedAt, updatedAt);

  const store = createBranchDashboard(db, { clock: () => Date.parse('2026-12-11T12:20:00.000Z') });
  const card = { source, itemId, provider: 'telegram', status: 'in_progress', title: 'Заявка', detail: 'Комментарий', sourceCreatedAt, updatedAt };
  const closed = { ...card, itemId: 'old-closed', status: 'closed' };
  assert.deepEqual(store.list([source]), [closed, card]);
  assert.deepEqual(store.get(source, itemId), card);
  assert.deepEqual(store.change(dashboardStatusInput(card), undefined, 'manager'), card);
  assert.equal(db.prepare('SELECT updated_by FROM branch_dashboard_statuses WHERE item_id = ?').get(itemId).updated_by, 'employee');
  assert.equal(db.prepare('SELECT status FROM branch_dashboard_statuses WHERE item_id = ?').get(itemId).status, 'in_progress');
  const postponed = store.change(dashboardStatusInput({ source, itemId, status: 'postponed' }), undefined, 'manager');
  const realized = store.change(dashboardStatusInput({ source, itemId: closed.itemId, status: 'realized' }), undefined, 'manager');
  assert.deepEqual(postponed, { ...card, status: 'postponed', updatedAt: '2026-12-11T12:20:00.000Z' });
  assert.deepEqual(realized, { ...closed, status: 'realized', updatedAt: postponed.updatedAt });
  const schemaVersion = () => db.prepare('PRAGMA schema_version').get().schema_version;
  const version = schemaVersion();
  const reopened = createBranchDashboard(db);
  assert.deepEqual(reopened.list([source]), [realized, postponed]);
  assert.equal(schemaVersion(), version);
});
