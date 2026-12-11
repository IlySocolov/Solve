import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const demoProviderKeys = { kkt: 'fiscal_receipts', sbp: 'sbp' };

function demoPaymentStates(states, db, tables) {
  const seller = tables.has('demo_tender_settings') ? db.prepare(`SELECT
    json_extract(document, '$.seller.name') AS name, json_extract(document, '$.seller.inn') AS inn
    FROM demo_tender_settings WHERE singleton = 1 AND json_valid(document)`).get() : null;
  const sellerReady = Boolean(seller?.name && /^\d{10}(?:\d{2})?$/.test(seller?.inn));
  const state = tables.has('demo_tender_settings') ? db.prepare(`SELECT
    json_extract(document, ?) AS enabled, json_extract(document, ?) AS status
    FROM demo_tender_settings WHERE singleton = 1 AND json_valid(document)`) : null;
  for (const [provider, key] of Object.entries(demoProviderKeys)) {
    const config = state?.get(`$.providers.${provider}.enabled`, `$.providers.${provider}.status`);
    states[key] = {
      legacyEnabled: true, mode: 'demo',
      status: config?.enabled && config.status === 'error' ? 'error'
        : sellerReady && config?.enabled && config.status === 'ready' ? 'ready' : 'needs_setup',
    };
  }
}

export function readLegacyBranchPluginProviders(path, {
  demoPayments = false, demoDetailing = false, migrateExisting = false,
} = {}) {
  const states = {};
  if (demoDetailing) {
    states.telephony = { legacyEnabled: true, status: 'ready', mode: 'demo' };
    states.messenger = { legacyEnabled: true, status: 'ready', mode: 'demo' };
  }
  const db = path && existsSync(path) ? new DatabaseSync(path, { readOnly: true }) : null;
  try {
    db?.exec('PRAGMA busy_timeout = 1000');
    const tables = new Set(db?.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('demo_tender_settings',
      'wash_checkout_settings', 'service_exolve_connection', 'service_telephony_providers',
      'service_max_connection', 'service_max_connections', 'branch_marketing_config')`).all().map(({ name }) => name));
    if (demoPayments) demoPaymentStates(states, db, tables);
    if (!states.sbp && tables.has('wash_checkout_settings') && db.prepare('SELECT 1 FROM wash_checkout_settings WHERE length(qr_image) > 0').get()) {
      states.sbp = { legacyEnabled: migrateExisting, status: 'ready' };
    }
    if (!states.telephony && (
      (tables.has('service_exolve_connection') && db.prepare(`SELECT 1 FROM service_exolve_connection
        WHERE singleton = 1 AND length(encrypted_key) > 0 AND length(connected_at) > 0`).get()) ||
      (tables.has('service_telephony_providers') && db.prepare(`SELECT 1 FROM service_telephony_providers
        WHERE length(encrypted) > 0 AND length(connected_at) > 0 AND length(checked_at) > 0 LIMIT 1`).get())
    )) {
      states.telephony = { legacyEnabled: migrateExisting, status: 'ready', mode: 'live' };
    }
    if (!states.messenger && (
      (tables.has('service_max_connection') && db.prepare(`SELECT 1 FROM service_max_connection
        WHERE singleton = 1 AND length(account_id) > 0 AND length(encrypted_session) > 0`).get()) ||
      (tables.has('service_max_connections') && db.prepare(`SELECT 1 FROM service_max_connections
        WHERE length(account_id) > 0 AND length(encrypted_session) > 0 LIMIT 1`).get())
    )) {
      states.messenger = { legacyEnabled: migrateExisting, status: 'ready', mode: 'live' };
    }
    if (tables.has('branch_marketing_config')) {
      const sections = db.prepare(`SELECT json_type(document, '$.config.sections.telephony') = 'false' AS telephonyOff,
        json_type(document, '$.config.sections.messenger') = 'false' AS messengerOff
        FROM branch_marketing_config WHERE singleton = 1 AND json_valid(document)`).get();
      if (sections?.telephonyOff && states.telephony) states.telephony.legacySectionEnabled = false;
      if (sections?.messengerOff && states.messenger) states.messenger.legacySectionEnabled = false;
    }
    return states;
  } finally {
    db?.close();
  }
}
