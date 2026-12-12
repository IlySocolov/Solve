import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { BRANCH_PLUGINS } from '../shared/branch-plugins.mjs';
import { createBranchPlugins } from './branch-plugins.mjs';

const wash = { tenantId: 'company-a', branchId: 'wash-a' };
const service = { tenantId: 'company-a', branchId: 'service-a' };
const other = { tenantId: 'company-b', branchId: 'wash-b' };
const archived = { tenantId: 'company-a', branchId: 'old-a' };
const suspended = { tenantId: 'company-c', branchId: 'wash-c' };

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE platform_organizations (id TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE platform_branches (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, status TEXT NOT NULL);
    CREATE TABLE platform_users (id TEXT PRIMARY KEY);
    INSERT INTO platform_organizations VALUES ('company-a', 'active'), ('company-b', 'active'), ('company-c', 'suspended');
    INSERT INTO platform_branches VALUES ('wash-a', 'company-a', 'active'), ('service-a', 'company-a', 'active'),
      ('old-a', 'company-a', 'archived'), ('wash-b', 'company-b', 'active'), ('wash-c', 'company-c', 'active');
    INSERT INTO platform_users VALUES ('operator-a'), ('operator-b');
    CREATE TABLE audit (actor TEXT, tenant TEXT, action TEXT, details TEXT);
  `);
  const insert = db.prepare('INSERT INTO audit VALUES (?, ?, ?, ?)');
  const identity = { audit(actor, tenant, action, details) { insert.run(actor, tenant, action, JSON.stringify(details)); } };
  return { db, identity, plugins: createBranchPlugins(db, { identity }) };
}

function item(result, key) {
  const plugin = result.plugins.find((item) => item.key === key);
  return [plugin.available, plugin.enabled, plugin.status];
}

test('by default branches have the complete unavailable catalog and trusted legacy readiness is branch-specific', (t) => {
  const { plugins } = fixture(t);
  const providerStates = { sbp: { legacyEnabled: true, status: 'ready', secret: 'internal only' } };
  const defaultPlugins = plugins.list(wash).plugins;
  assert.deepEqual(defaultPlugins.map((item) => item.key).sort(), [
    'camera_monitoring', 'dashboard', 'fiscal_receipts', 'messenger', 'sbp', 'telephony', 'website_leads',
  ]);
  assert.ok(defaultPlugins.every((item) => !item.available && !item.enabled && item.status === 'unavailable'));
  const existing = plugins.list(wash, providerStates);
  assert.deepEqual(item(existing, 'sbp'), [true, true, 'ready']);
  assert.deepEqual(Object.keys(existing.plugins.find((item) => item.key === 'sbp')).sort(), ['available', 'enabled', 'key', 'label', 'status']);
  assert.deepEqual(item(plugins.list(service), 'sbp'), [false, false, 'unavailable']);
  assert.deepEqual(item(plugins.list(other), 'sbp'), [false, false, 'unavailable']);
  assert.throws(() => plugins.list({ tenantId: other.tenantId, branchId: wash.branchId }), { status: 404 });
});

test('Dashboard has no provider setup and requires a separate branch activation', (t) => {
  const { plugins } = fixture(t);
  assert.throws(() => plugins.requireNewOperation(service, 'dashboard'), { code: 'BRANCH_PLUGIN_UNAVAILABLE' });
  assert.deepEqual(item(plugins.setEnabled(service, 'dashboard', true, 'admin'), 'dashboard'), [true, true, 'ready']);
  assert.equal(plugins.requireNewOperation(service, 'dashboard').label, 'Dashboard Marketing');
  assert.deepEqual(item(plugins.list(wash), 'dashboard'), [false, false, 'unavailable']);
  plugins.setEnabled(service, 'dashboard', false, 'admin');
  assert.throws(() => plugins.requireNewOperation(service, 'dashboard'), { code: 'BRANCH_PLUGIN_DISABLED' });
});

test('legacy migration freezes grants once and leaves earlier decisions intact', (t) => {
  const { plugins } = fixture(t);
  const registry = [wash, service, other].map(({ branchId: id, tenantId }) => ({ id, tenantId }));
  const configured = { sbp: { legacyEnabled: true, status: 'ready' }, camera_monitoring: { legacyEnabled: true, status: 'ready' } };
  plugins.setAvailability(wash, 'camera_monitoring', false, 'platform-owner');
  plugins.migrateLegacy(registry, ({ id }) => id === wash.branchId ? configured : {});
  const currentProvider = { sbp: { status: 'ready' }, camera_monitoring: { status: 'ready' } };
  assert.deepEqual(item(plugins.list(wash, currentProvider), 'sbp'), [true, true, 'ready']);
  assert.deepEqual(item(plugins.list(wash, currentProvider), 'camera_monitoring'), [false, false, 'unavailable']);
  plugins.migrateLegacy(registry, () => configured);
  assert.deepEqual(item(plugins.list(other, currentProvider), 'sbp'), [false, false, 'unavailable']);
});

test('one migration combines old terminal and fiscal grants without reviving an unavailable grant', (t) => {
  const { db, plugins } = fixture(t);
  const card = 'payment_terminal';
  const fiscal = 'fiscal_receipts';
  const insert = db.prepare('INSERT INTO platform_branch_plugins (branch_id,plugin_key,available,enabled) VALUES (?,?,?,?)');
  insert.run(wash.branchId, card, 1, 1);
  insert.run(wash.branchId, fiscal, 1, 0);
  insert.run(service.branchId, card, 1, 0);
  insert.run(other.branchId, card, 0, 1);
  insert.run(archived.branchId, card, 1, 1);
  insert.run(suspended.branchId, card, 1, 0);
  insert.run(suspended.branchId, fiscal, 1, 1);
  db.prepare('INSERT INTO platform_branch_plugins (branch_id,plugin_key,enabled) VALUES (?,?,?)')
    .run(service.branchId, fiscal, 1);
  db.exec("INSERT INTO platform_branches VALUES ('new-a', 'company-a', 'active')");

  const active = [wash, service, other].map(({ branchId: id, tenantId }) => ({ id, tenantId }));
  const provider = { [fiscal]: { status: 'ready' } };
  plugins.migrateLegacy(active, () => provider);
  assert.deepEqual(item(plugins.list(wash, provider), fiscal), [true, true, 'ready']);
  assert.deepEqual(item(plugins.list(service, provider), fiscal), [true, false, 'disabled']);
  assert.deepEqual(item(plugins.list(other, provider), fiscal), [false, false, 'unavailable']);
  assert.deepEqual(item(plugins.list({ tenantId: wash.tenantId, branchId: 'new-a' }, provider), fiscal), [false, false, 'unavailable']);
  for (const scope of [archived, suspended]) {
    assert.deepEqual(item(plugins.list(scope, provider), fiscal), [false, false, 'unavailable']);
  }
  db.exec("UPDATE platform_branches SET status = 'active' WHERE id = 'old-a'");
  db.exec("UPDATE platform_organizations SET status = 'active' WHERE id = 'company-c'");
  for (const scope of [archived, suspended]) {
    assert.deepEqual(item(plugins.list(scope, provider), fiscal), [true, true, 'ready']);
  }
  const old = db.prepare('SELECT available,enabled FROM platform_branch_plugins WHERE branch_id=? AND plugin_key=?');
  assert.deepEqual({ ...old.get(wash.branchId, card) }, { available: 1, enabled: 1 });
  assert.deepEqual({ ...old.get(other.branchId, card) }, { available: 0, enabled: 1 });
  assert.throws(() => plugins.setEnabled(wash, card, true, 'admin'), { status: 404 });
  assert.throws(() => plugins.requireNewOperation(wash, card, provider), { status: 404 });

  plugins.setEnabled(wash, fiscal, false, 'admin', provider);
  plugins.migrateLegacy(active, () => assert.fail('completed migrations must not inspect providers again'));
  assert.deepEqual(item(plugins.list(wash, provider), fiscal), [true, false, 'disabled']);
});

test('all plugins can be independently switched off and back on in wash and service branches', (t) => {
  const { plugins } = fixture(t);
  for (const [branch, sibling] of [[wash, service], [service, wash]]) {
    for (const { key } of BRANCH_PLUGINS) {
      const state = { [key]: { status: 'ready' } };
      assert.deepEqual(item(plugins.list(sibling, state), key), [false, false, 'unavailable']);
      assert.deepEqual(item(plugins.setEnabled(branch, key, true, 'admin', state), key), [true, true, 'ready']);
      assert.equal(plugins.requireNewOperation(branch, key, state).status, 'ready');
      assert.deepEqual(item(plugins.setEnabled(branch, key, false, 'admin', state), key), [true, false, 'disabled']);
      assert.throws(() => plugins.requireNewOperation(branch, key, state), { code: 'BRANCH_PLUGIN_DISABLED' });
      plugins.setEnabled(branch, key, true, 'admin', state);
      assert.equal(plugins.requireNewOperation(branch, key, state).status, 'ready');
      plugins.setAvailability(branch, key, false, 'admin', state);
      assert.throws(() => plugins.requireNewOperation(branch, key, state), { code: 'BRANCH_PLUGIN_UNAVAILABLE' });
    }
  }
});

test('communications have a separate one-time migration and preserve explicit grants and denials', (t) => {
  const { db, plugins } = fixture(t);
  db.prepare('INSERT INTO platform_branch_plugin_migrations VALUES (?)').run('legacy-branch-plugins-v1');
  db.prepare("INSERT INTO platform_branch_plugins VALUES (?, 'marketing', 0, 0)").run(wash.branchId);
  plugins.setAvailability(service, 'messenger', true, 'admin');
  const live = { legacyEnabled: true, mode: 'live', status: 'ready' };
  const demo = { legacyEnabled: true, mode: 'demo', status: 'ready' };
  const existing = { telephony: live, messenger: live, website_leads: live };
  const runtime = { telephony: { mode: 'live', status: 'ready' }, messenger: { mode: 'live', status: 'ready' } };
  const branches = [wash, service, other, archived].map(({ branchId: id, tenantId }) => ({ id, tenantId }));
  plugins.migrateLegacy(branches, ({ id }) => id === other.branchId ? { telephony: demo, messenger: demo } : existing);
  assert.equal(plugins.list(wash, runtime).plugins.some(({ key }) => key === 'marketing'), false);
  assert.throws(() => plugins.setEnabled(wash, 'marketing', true, 'admin'), { code: 'BRANCH_PLUGIN_NOT_FOUND' });
  assert.throws(() => plugins.setAvailability(wash, 'marketing', true, 'admin'), { code: 'BRANCH_PLUGIN_NOT_FOUND' });
  assert.throws(() => plugins.requireNewOperation(wash, 'marketing'), { code: 'BRANCH_PLUGIN_NOT_FOUND' });
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM platform_branch_plugins WHERE plugin_key = 'marketing'").get().count, 1);
  assert.deepEqual(item(plugins.list(wash, runtime), 'telephony'), [false, false, 'unavailable']);
  assert.deepEqual(item(plugins.list(wash, runtime), 'messenger'), [false, false, 'unavailable']);
  assert.deepEqual(item(plugins.list(service, runtime), 'telephony'), [true, true, 'ready']);
  assert.deepEqual(item(plugins.list(service, runtime), 'messenger'), [true, false, 'disabled']);
  assert.deepEqual(item(plugins.list(service, runtime), 'website_leads'), [false, false, 'unavailable']);
  assert.deepEqual(item(plugins.list(other, { telephony: demo }), 'telephony'), [true, true, 'ready']);
  assert.deepEqual(item(plugins.list(archived, runtime), 'telephony'), [false, false, 'unavailable']);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM platform_branch_plugin_migrations').get().count, 3);
  plugins.migrateLegacy(branches, () => assert.fail('completed migrations must not inspect providers again'));
});

test('known demo connectors inherit retired marketing restrictions only until their own settings are stored', (t) => {
  const { db, plugins } = fixture(t);
  const demo = { legacyEnabled: true, mode: 'demo', status: 'ready' };
  const providers = { telephony: demo, messenger: { ...demo, legacySectionEnabled: false } };
  const legacy = db.prepare("INSERT INTO platform_branch_plugins VALUES (?, 'marketing', ?, ?)");
  legacy.run(service.branchId, 1, 1);
  legacy.run(other.branchId, 0, 0);
  assert.deepEqual(item(plugins.list(service, providers), 'telephony'), [true, true, 'ready']);
  assert.deepEqual(item(plugins.list(service, providers), 'messenger'), [true, false, 'disabled']);
  for (const key of ['telephony', 'messenger']) {
    assert.throws(() => plugins.requireNewOperation(other, key, providers), { code: 'BRANCH_PLUGIN_UNAVAILABLE' });
  }
  plugins.migrateLegacy([{ id: service.branchId, tenantId: service.tenantId }, { id: other.branchId, tenantId: other.tenantId }],
    () => providers);
  const oldSettings = db.prepare("UPDATE platform_branch_plugins SET available = ?, enabled = ? WHERE branch_id = ? AND plugin_key = 'marketing'");
  oldSettings.run(1, 0, service.branchId);
  assert.equal(plugins.requireNewOperation(service, 'telephony', providers).status, 'ready');
  assert.throws(() => plugins.requireNewOperation(service, 'messenger', providers), { code: 'BRANCH_PLUGIN_DISABLED' });
  plugins.setEnabled(service, 'messenger', true, 'admin', providers);
  assert.equal(plugins.requireNewOperation(service, 'messenger', providers).status, 'ready');
  oldSettings.run(1, 1, other.branchId);
  assert.throws(() => plugins.requireNewOperation(other, 'telephony', providers), { code: 'BRANCH_PLUGIN_UNAVAILABLE' });
});

test('legacy assignments stay stored without appearing in the branch registry', (t) => {
  const { db, plugins } = fixture(t);
  const old = db.prepare('INSERT INTO platform_branch_plugin_notification_recipients VALUES (?, ?, ?)');
  const keys = ['telephony', 'messenger', 'website_leads'];
  for (const key of keys) {
    old.run(service.branchId, key, 'operator-a');
    plugins.setEnabled(service, key, true, 'admin');
  }
  const visible = plugins.list(service).plugins.filter(({ key }) => keys.includes(key));
  assert.ok(visible.every(({ enabled }) => enabled));
  assert.ok(visible.every((entry) => !Object.hasOwn(entry, 'notificationUserId') && !Object.hasOwn(entry, 'receivesNotifications')));
  assert.equal(db.prepare('SELECT count(*) AS count FROM platform_branch_plugin_notification_recipients').get().count, keys.length);
});

test('platform activation rolls back both flags on audit failure and leaves other branches untouched', (t) => {
  const { db, plugins } = fixture(t);
  const key = 'website_leads';
  assert.deepEqual(item(plugins.setEnabled(wash, key, false, 'admin'), key), [false, false, 'unavailable']);
  const failingAudit = createBranchPlugins(db, { identity: { audit() { throw new Error('test activation audit failure'); } } });
  assert.throws(() => failingAudit.setEnabled(wash, key, true, 'admin'), /test activation audit failure/);
  assert.deepEqual(item(plugins.list(wash), key), [false, false, 'unavailable']);
  assert.deepEqual(item(plugins.setEnabled(wash, key, true, 'admin'), key), [true, true, 'needs_setup']);
  assert.deepEqual(item(plugins.list(service), key), [false, false, 'unavailable']);
});

test('legacy grants and platform activation are independent per plugin and branch', (t) => {
  const { plugins, db } = fixture(t);
  const key = 'fiscal_receipts';
  assert.deepEqual(item(plugins.setAvailability(wash, key, true, 'platform-owner'), key), [true, false, 'disabled']);
  // Later provision of provider configuration does not opt a branch in to a paid operation.
  const ready = { [key]: { legacyEnabled: true, status: 'ready' } };
  assert.throws(() => plugins.requireNewOperation(wash, key, ready), { code: 'BRANCH_PLUGIN_DISABLED' });
  assert.deepEqual(item(plugins.setEnabled(wash, key, true, 'platform-owner'), key), [true, true, 'needs_setup']);
  assert.throws(() => plugins.requireNewOperation(wash, key), { code: 'BRANCH_PLUGIN_NOT_READY' });
  assert.throws(() => plugins.requireNewOperation(wash, key, { [key]: { status: 'error' } }), { code: 'BRANCH_PLUGIN_NOT_READY' });
  assert.equal(plugins.requireNewOperation(wash, key, ready).status, 'ready');
  assert.deepEqual(item(plugins.list(wash), 'sbp'), [false, false, 'unavailable']);
  for (const scope of [service, other]) assert.deepEqual(item(plugins.list(scope), key), [false, false, 'unavailable']);
  assert.deepEqual(item(plugins.setAvailability(wash, key, false, 'platform-owner', ready), key), [false, false, 'unavailable']);
  assert.throws(() => plugins.requireNewOperation(wash, key, ready), { code: 'BRANCH_PLUGIN_UNAVAILABLE' });
  assert.deepEqual(item(plugins.setAvailability(wash, key, true, 'platform-owner', ready), key), [true, true, 'ready']);
  assert.deepEqual(item(plugins.setEnabled(wash, key, false, 'platform-owner', ready), key), [true, false, 'disabled']);
  assert.deepEqual(db.prepare('SELECT actor, tenant, action FROM audit ORDER BY rowid').all().map(({ actor, tenant, action }) => [actor, tenant, action]), [
    ['platform-owner', wash.tenantId, 'branch.plugin_availability_changed'],
    ['platform-owner', wash.tenantId, 'branch.plugin_enabled_changed'],
    ['platform-owner', wash.tenantId, 'branch.plugin_availability_changed'],
    ['platform-owner', wash.tenantId, 'branch.plugin_availability_changed'],
    ['platform-owner', wash.tenantId, 'branch.plugin_enabled_changed'],
  ]);
});

test('policy updates are durable, idempotent and rollback with the audit', (t) => {
  const { db, plugins, identity } = fixture(t);
  const provider = { camera_monitoring: { legacyEnabled: true, status: 'ready' } };
  plugins.setAvailability(wash, 'camera_monitoring', false, 'owner');
  const reopened = createBranchPlugins(db, { identity });
  assert.deepEqual(item(reopened.list(wash, provider), 'camera_monitoring'), [false, false, 'unavailable']);
  reopened.setAvailability(wash, 'camera_monitoring', false, 'owner', provider);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM audit').get().count, 1);
  const failingAudit = createBranchPlugins(db, { identity: { audit() { throw new Error('test audit failure'); } } });
  assert.throws(() => failingAudit.setAvailability(wash, 'camera_monitoring', true, 'owner', provider), /test audit failure/);
  assert.deepEqual(item(reopened.list(wash, provider), 'camera_monitoring'), [false, false, 'unavailable']);
});

test('archived and suspended branches are visible but unavailable, with scoped and validated writes', (t) => {
  const { plugins, db } = fixture(t);
  const provider = { camera_monitoring: { legacyEnabled: true, status: 'ready' } };
  for (const scope of [archived, suspended]) {
    assert.deepEqual(item(plugins.list(scope, provider), 'camera_monitoring'), [false, false, 'unavailable']);
    assert.throws(() => plugins.setAvailability(scope, 'camera_monitoring', true, 'owner', provider), { code: 'BRANCH_PLUGIN_UNAVAILABLE' });
    assert.throws(() => plugins.setEnabled(scope, 'camera_monitoring', true, 'owner', provider), { code: 'BRANCH_PLUGIN_UNAVAILABLE' });
  }
  assert.throws(() => plugins.setAvailability({ tenantId: other.tenantId, branchId: wash.branchId }, 'camera_monitoring', true, 'owner'), { status: 404 });
  assert.throws(() => plugins.setAvailability(wash, 'payment_market', true, 'owner'), { status: 404 });
  assert.throws(() => plugins.setAvailability(wash, 'camera_monitoring', 'true', 'owner'), { status: 400 });
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM audit').get().count, 0);
});
