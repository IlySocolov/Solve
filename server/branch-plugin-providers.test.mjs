import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readLegacyBranchPluginProviders } from './branch-plugin-providers.mjs';

function fixture(t) {
  const root = resolve(tmpdir());
  const prefix = 'solve-branch-plugin-providers-';
  const directory = mkdtempSync(join(root, prefix));
  t.after(() => {
    assert.equal(dirname(directory), root);
    assert.ok(basename(directory).startsWith(prefix));
    rmSync(directory, { recursive: true, force: true });
  });
  return { path: join(directory, 'branch.sqlite'), missing: join(directory, 'missing.sqlite') };
}

test('demo checkout status is safe and old SBP setup only receives a grant during migration', (t) => {
  const { path, missing } = fixture(t);
  const db = new DatabaseSync(path);
  try {
    db.exec(`CREATE TABLE demo_tender_settings(singleton INTEGER, document TEXT);
      CREATE TABLE wash_checkout_settings(qr_image BLOB);
      INSERT INTO wash_checkout_settings VALUES (X'01');`);
    db.prepare('INSERT INTO demo_tender_settings VALUES (1, ?)').run(JSON.stringify({
      seller: { name: 'Фикстура', inn: '1234567890' },
      providers: { kkt: { enabled: true, status: 'ready', encryptedCredential: 'fixture' },
        card: { enabled: false, status: 'ready' }, sbp: { enabled: true, status: 'error' } },
    }));
  } finally {
    db.close();
  }
  assert.deepEqual(readLegacyBranchPluginProviders(path, { demoPayments: true }), {
    fiscal_receipts: { legacyEnabled: true, mode: 'demo', status: 'ready' },
    sbp: { legacyEnabled: true, mode: 'demo', status: 'error' },
  });
  assert.deepEqual(readLegacyBranchPluginProviders(path), { sbp: { legacyEnabled: false, status: 'ready' } });
  assert.deepEqual(readLegacyBranchPluginProviders(path, { migrateExisting: true }), { sbp: { legacyEnabled: true, status: 'ready' } });
  assert.equal(readLegacyBranchPluginProviders(missing, { demoPayments: true }).fiscal_receipts.status, 'needs_setup');
});

test('only configured legacy telephony and MAX provide migration candidates', (t) => {
  const { path } = fixture(t);
  const db = new DatabaseSync(path);
  try {
    db.exec(`CREATE TABLE service_exolve_connection(singleton INTEGER, encrypted_key TEXT, connected_at TEXT);
      CREATE TABLE service_telephony_providers(provider TEXT, encrypted TEXT, connected_at TEXT, checked_at TEXT);
      CREATE TABLE service_max_connection(singleton INTEGER, account_id TEXT, encrypted_session TEXT);
      CREATE TABLE service_messenger_connections(provider TEXT, active INTEGER);
      CREATE TABLE branch_marketing_config(singleton INTEGER, document TEXT);
      INSERT INTO service_messenger_connections VALUES ('max', 1);
      INSERT INTO service_exolve_connection VALUES (1, '', '2026-12-01');
      INSERT INTO service_telephony_providers VALUES ('mango', 'fixture', '2026-12-01', '');
      INSERT INTO service_max_connection VALUES (1, 'fixture', '');`);
    assert.deepEqual(readLegacyBranchPluginProviders(path, { migrateExisting: true }), {});
    db.exec(`UPDATE service_exolve_connection SET encrypted_key = 'fixture';
      UPDATE service_max_connection SET encrypted_session = 'fixture';`);
    assert.deepEqual(readLegacyBranchPluginProviders(path), {
      telephony: { legacyEnabled: false, status: 'ready', mode: 'live' },
      messenger: { legacyEnabled: false, status: 'ready', mode: 'live' },
    });
    db.exec(`DELETE FROM service_exolve_connection;
      UPDATE service_telephony_providers SET checked_at = '2026-12-01';`);
    assert.deepEqual(readLegacyBranchPluginProviders(path, { migrateExisting: true }), {
      telephony: { legacyEnabled: true, status: 'ready', mode: 'live' },
      messenger: { legacyEnabled: true, status: 'ready', mode: 'live' },
    });
    db.prepare('INSERT INTO branch_marketing_config VALUES (1, ?)')
      .run(JSON.stringify({ config: { sections: { telephony: false, messenger: true } } }));
    const migrated = readLegacyBranchPluginProviders(path, { migrateExisting: true });
    assert.equal(migrated.telephony.legacySectionEnabled, false);
    assert.equal(migrated.messenger.legacySectionEnabled, undefined);
    assert.equal(readLegacyBranchPluginProviders(path, { demoDetailing: true }).telephony.legacySectionEnabled, false);
  } finally {
    db.close();
  }
});

test('the explicitly scoped detailing demo only reports demo communications', (t) => {
  const { missing } = fixture(t);
  assert.deepEqual(readLegacyBranchPluginProviders(missing), {});
  assert.deepEqual(readLegacyBranchPluginProviders(missing, { demoDetailing: true }), {
    telephony: { legacyEnabled: true, status: 'ready', mode: 'demo' },
    messenger: { legacyEnabled: true, status: 'ready', mode: 'demo' },
  });
});
