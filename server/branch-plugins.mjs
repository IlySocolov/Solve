import { BRANCH_PLUGINS, isBranchPluginKey } from '../shared/branch-plugins.mjs';
import { RequestError } from './orders.mjs';

const providerStatuses = new Set(['needs_setup', 'ready', 'error']);
const legacyCommunicationKeys = ['telephony', 'messenger'];
const fiscalUnionMigration = 'legacy-terminal-fiscal-union-v1';
const legacyMigrations = [
  { name: 'legacy-branch-plugins-v1', keys: ['camera_monitoring', 'fiscal_receipts', 'sbp'] },
  { name: 'legacy-branch-plugin-communications-v1', keys: legacyCommunicationKeys },
];

function missingBranch() {
  return new RequestError(404, 'Филиал не найден.', 'BRANCH_PLUGIN_BRANCH_NOT_FOUND');
}

function unavailable() {
  return new RequestError(403, 'Плагин недоступен для этого филиала.', 'BRANCH_PLUGIN_UNAVAILABLE');
}

function pluginKey(key) {
  if (!isBranchPluginKey(key)) throw new RequestError(404, 'Плагин не найден.', 'BRANCH_PLUGIN_NOT_FOUND');
}

function legacyFlags(key, provider, legacyMarketing) {
  const configured = provider?.legacyEnabled === true;
  if (!legacyCommunicationKeys.includes(key)) return { available: configured, enabled: configured };
  // Honor the retired marketing plugin's flags until the branch has separate communications settings.
  const available = configured && legacyMarketing?.available !== 0;
  return { available, enabled: available && legacyMarketing?.enabled !== 0 && provider.legacySectionEnabled !== false };
}

function readPlugin(plugin, stored, provider, branchActive, legacyMarketing) {
  const defaults = legacyFlags(plugin.key, provider, stored ? undefined : legacyMarketing);
  const available = branchActive && (stored?.available == null ? defaults.available : stored.available === 1);
  const enabled = available && (stored?.enabled == null ? defaults.enabled : stored.enabled === 1);
  const providerStatus = plugin.key === 'dashboard' ? 'ready'
    : providerStatuses.has(provider?.status) ? provider.status : 'needs_setup';
  const status = !available ? 'unavailable' : !enabled ? 'disabled' : providerStatus;
  const mode = ['demo', 'live'].includes(provider?.mode) ? provider.mode : undefined;
  const entry = { ...plugin, available, enabled, status, ...(mode && { mode }) };
  if (plugin.key === 'sbp' && available && typeof provider?.staticQr === 'boolean') {
    entry.staticQr = provider.staticQr;
    if (Number.isSafeInteger(provider.staticQrVersion)) entry.staticQrVersion = provider.staticQrVersion;
  }
  if (plugin.key === 'sbp' && available && provider?.dynamicCheckout) {
    const { configured, ready, checkedAt, provider: key, minimumKopecks, maximumKopecks } = provider.dynamicCheckout;
    entry.dynamicCheckout = { configured, ready, checkedAt, provider: key, minimumKopecks, maximumKopecks };
  }
  if (plugin.key === 'fiscal_receipts' && enabled && provider?.terminalCheckout?.configured === true) {
    entry.terminalCheckout = { configured: true, ready: provider.terminalCheckout.ready === true };
  }
  return entry;
}

export function createBranchPlugins(db, { identity }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_branch_plugins (
      branch_id TEXT NOT NULL REFERENCES platform_branches(id) ON DELETE CASCADE,
      plugin_key TEXT NOT NULL,
      available INTEGER CHECK (available IN (0, 1)),
      enabled INTEGER CHECK (enabled IN (0, 1)),
      CHECK (available IS NOT NULL OR enabled IS NOT NULL),
      PRIMARY KEY (branch_id, plugin_key)
    );
    CREATE TABLE IF NOT EXISTS platform_branch_plugin_migrations (
      name TEXT PRIMARY KEY
    );
    -- Keep legacy assignments for compatibility with the previous server release.
    CREATE TABLE IF NOT EXISTS platform_branch_plugin_notification_recipients (
      branch_id TEXT NOT NULL REFERENCES platform_branches(id) ON DELETE CASCADE,
      plugin_key TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
      PRIMARY KEY (branch_id, plugin_key)
    );
  `);

  const branch = db.prepare(`SELECT b.status AS branchStatus, o.status AS organizationStatus
    FROM platform_branches b JOIN platform_organizations o ON o.id = b.tenant_id
    WHERE b.tenant_id = ? AND b.id = ?`);
  const flags = db.prepare('SELECT plugin_key, available, enabled FROM platform_branch_plugins WHERE branch_id = ?');
  const one = db.prepare('SELECT available, enabled FROM platform_branch_plugins WHERE branch_id = ? AND plugin_key = ?');
  const migrated = db.prepare('SELECT 1 FROM platform_branch_plugin_migrations WHERE name = ?');
  const markMigrated = db.prepare('INSERT INTO platform_branch_plugin_migrations(name) VALUES (?)');
  const rememberLegacy = db.prepare(`INSERT INTO platform_branch_plugins (branch_id, plugin_key, available, enabled) VALUES (?, ?, ?, ?)
    ON CONFLICT (branch_id, plugin_key) DO NOTHING`);
  const mergeLegacyTerminalGrants = db.prepare(`
    INSERT INTO platform_branch_plugins (branch_id, plugin_key, available, enabled)
    SELECT card.branch_id, 'fiscal_receipts',
      CASE WHEN card.available = 1 OR fiscal.available = 1 THEN 1 ELSE 0 END,
      CASE WHEN (card.available = 1 AND card.enabled = 1) OR (fiscal.available = 1 AND fiscal.enabled = 1) THEN 1 ELSE 0 END
    FROM platform_branch_plugins card
    LEFT JOIN platform_branch_plugins fiscal ON fiscal.branch_id = card.branch_id AND fiscal.plugin_key = 'fiscal_receipts'
    WHERE card.plugin_key = 'payment_terminal'
    ON CONFLICT (branch_id, plugin_key) DO UPDATE SET available = excluded.available, enabled = excluded.enabled
  `);
  const writeAvailability = db.prepare(`INSERT INTO platform_branch_plugins (branch_id, plugin_key, available, enabled) VALUES (?, ?, ?, ?)
    ON CONFLICT (branch_id, plugin_key) DO UPDATE SET available = excluded.available,
      enabled = COALESCE(platform_branch_plugins.enabled, excluded.enabled)`);
  const writeOperationalState = db.prepare(`INSERT INTO platform_branch_plugins (branch_id, plugin_key, available, enabled)
    VALUES (?, ?, ?, ?) ON CONFLICT (branch_id, plugin_key) DO UPDATE SET available = excluded.available, enabled = excluded.enabled`);
  function branchIsActive({ tenantId, branchId } = {}) {
    if (typeof tenantId !== 'string' || typeof branchId !== 'string') throw missingBranch();
    const row = branch.get(tenantId, branchId);
    if (!row) throw missingBranch();
    return row.branchStatus === 'active' && row.organizationStatus === 'active';
  }

  function list(scope, providerStates = {}) {
    const active = branchIsActive(scope);
    const stored = new Map(flags.all(scope.branchId).map((row) => [row.plugin_key, row]));
    const plugins = BRANCH_PLUGINS.map((plugin) =>
      readPlugin(plugin, stored.get(plugin.key), providerStates[plugin.key], active, stored.get('marketing')));
    return { plugins };
  }

  function migrateLegacy(branches, providerStatesFor) {
    if (migrated.get(fiscalUnionMigration) && legacyMigrations.every(({ name }) => migrated.get(name))) return;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!migrated.get(fiscalUnionMigration)) {
        // Fold stored grants across all branches, including archived ones. Keep old terminal rows for rollback.
        mergeLegacyTerminalGrants.run();
        markMigrated.run(fiscalUnionMigration);
      }
      const pending = legacyMigrations.filter(({ name }) => !migrated.get(name));
      const keys = pending.flatMap((migration) => migration.keys);
      if (keys.length) {
        for (const candidate of branches) {
          const branchId = candidate.id;
          if (!branchIsActive({ tenantId: candidate.tenantId, branchId })) continue;
          const states = providerStatesFor(candidate);
          for (const key of keys) {
            const provider = states[key];
            if (provider?.legacyEnabled !== true) continue;
            const legacyMarketing = legacyCommunicationKeys.includes(key) ? one.get(branchId, 'marketing') : undefined;
            const { available, enabled } = legacyFlags(key, provider, legacyMarketing);
            rememberLegacy.run(branchId, key, Number(available), Number(enabled));
          }
        }
      }
      for (const { name } of pending) markMigrated.run(name);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function readStoredPlugin(branchId, plugin, stored, provider, active) {
    const legacyMarketing = !stored && legacyCommunicationKeys.includes(plugin.key) ? one.get(branchId, 'marketing') : undefined;
    return readPlugin(plugin, stored, provider, active, legacyMarketing);
  }

  function change(scope, key, field, value, actorId, providerStates) {
    pluginKey(key);
    if (typeof value !== 'boolean') {
      throw new RequestError(400, 'Укажите состояние плагина.', 'BRANCH_PLUGIN_INVALID_STATE');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!branchIsActive(scope)) throw unavailable();
      const { tenantId, branchId } = scope;
      const plugin = BRANCH_PLUGINS.find((item) => item.key === key);
      const stored = one.get(branchId, key);
      const previous = readStoredPlugin(branchId, plugin, stored, providerStates[key], true);
      const needsGrant = field === 'enabled' && value && stored?.available !== 1;
      if (stored?.[field] !== Number(value) || needsGrant) {
        if (field === 'available') writeAvailability.run(branchId, key, Number(value), Number(previous.enabled));
        else writeOperationalState.run(branchId, key, Number(value || previous.available), Number(value));
        const current = readPlugin(plugin, one.get(branchId, key), providerStates[key], true);
        identity.audit(actorId, tenantId, field === 'available' ? 'branch.plugin_availability_changed' : 'branch.plugin_enabled_changed', {
          branchId, key, available: current.available, enabled: current.enabled,
          previousAvailable: previous.available, previousEnabled: previous.enabled,
        });
      }
      const result = list(scope, providerStates);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function requireNewOperation(scope, key, providerStates = {}) {
    pluginKey(key);
    const active = branchIsActive(scope);
    const plugin = BRANCH_PLUGINS.find((item) => item.key === key);
    const current = readStoredPlugin(scope.branchId, plugin, one.get(scope.branchId, key), providerStates[key], active);
    if (!current.available) throw unavailable();
    if (!current.enabled) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED');
    if (current.status !== 'ready') {
      throw new RequestError(409, 'Плагин пока не готов к работе.', 'BRANCH_PLUGIN_NOT_READY');
    }
    return current;
  }

  return {
    list,
    migrateLegacy,
    setAvailability: (scope, key, available, actorId, providerStates = {}) =>
      change(scope, key, 'available', available, actorId, providerStates),
    setEnabled: (scope, key, enabled, actorId, providerStates = {}) =>
      change(scope, key, 'enabled', enabled, actorId, providerStates),
    requireNewOperation,
  };
}
