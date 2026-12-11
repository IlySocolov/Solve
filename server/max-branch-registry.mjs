import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { RequestError } from './orders.mjs';

function identifier(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\p{Cc}]/u.test(value)) {
    throw new Error('Invalid MAX registry identifier');
  }
  return value.trim();
}

export function createMaxBranchRegistry(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_max_registry_key (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      secret BLOB NOT NULL CHECK (length(secret) = 32)
    );
    CREATE TABLE IF NOT EXISTS platform_max_branch_claims (
      account_hash TEXT PRIMARY KEY NOT NULL,
      tenant_id TEXT NOT NULL,
      branch_id TEXT NOT NULL UNIQUE,
      claim_id TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS platform_max_account_claims (
      account_hash TEXT PRIMARY KEY NOT NULL,
      tenant_id TEXT NOT NULL,
      branch_id TEXT NOT NULL,
      claim_id TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS platform_max_account_claims_branch ON platform_max_account_claims (tenant_id, branch_id);
    INSERT OR IGNORE INTO platform_max_account_claims SELECT account_hash, tenant_id, branch_id, claim_id
      FROM platform_max_branch_claims;
    CREATE TRIGGER IF NOT EXISTS platform_max_legacy_claim_guard BEFORE INSERT ON platform_max_branch_claims
    WHEN EXISTS (SELECT 1 FROM platform_max_account_claims AS existing WHERE existing.account_hash = NEW.account_hash
      AND (existing.tenant_id != NEW.tenant_id OR existing.branch_id != NEW.branch_id))
    BEGIN
      SELECT RAISE(IGNORE);
    END;
    CREATE TRIGGER IF NOT EXISTS platform_max_legacy_claim_insert AFTER INSERT ON platform_max_branch_claims
    BEGIN
      INSERT OR IGNORE INTO platform_max_account_claims VALUES (NEW.account_hash, NEW.tenant_id, NEW.branch_id, NEW.claim_id);
    END;
    CREATE TRIGGER IF NOT EXISTS platform_max_legacy_claim_delete AFTER DELETE ON platform_max_branch_claims
    BEGIN
      DELETE FROM platform_max_account_claims WHERE account_hash = OLD.account_hash AND tenant_id = OLD.tenant_id
        AND branch_id = OLD.branch_id AND claim_id = OLD.claim_id;
    END;
  `);
  const loadSecret = db.prepare('SELECT secret FROM platform_max_registry_key WHERE singleton = 1');
  let secret = loadSecret.get()?.secret;
  if (!secret) {
    db.prepare(`INSERT INTO platform_max_registry_key (singleton, secret) VALUES (1, ?)
      ON CONFLICT(singleton) DO NOTHING`).run(randomBytes(32));
    secret = loadSecret.get()?.secret;
  }
  if (secret?.byteLength !== 32) throw new Error('Invalid MAX registry key');

  const hashAccount = (accountId) => createHmac('sha256', secret)
    .update('solve-max-provider-account-v1\n').update(identifier(accountId)).digest('hex');
  const save = db.prepare(`
    INSERT INTO platform_max_account_claims (account_hash, tenant_id, branch_id, claim_id)
    VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING
  `);
  const mirrorPrimary = db.prepare(`INSERT INTO platform_max_branch_claims (account_hash, tenant_id, branch_id, claim_id)
    VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`);
  const find = db.prepare(`
    SELECT tenant_id AS tenantId, branch_id AS branchId, claim_id AS claimId FROM platform_max_account_claims WHERE account_hash = ?
  `);
  const remove = db.prepare(`
    DELETE FROM platform_max_account_claims WHERE account_hash = ? AND tenant_id = ? AND branch_id = ?
  `);
  const findBranch = db.prepare('SELECT account_hash AS hash FROM platform_max_account_claims WHERE tenant_id = ? AND branch_id = ?');
  const removeLegacy = db.prepare('DELETE FROM platform_max_branch_claims WHERE account_hash = ? AND tenant_id = ? AND branch_id = ?');
  const rollbackLegacy = db.prepare(`
    DELETE FROM platform_max_branch_claims WHERE account_hash = ? AND tenant_id = ? AND branch_id = ? AND claim_id = ?
  `);
  const rollback = db.prepare(`
    DELETE FROM platform_max_account_claims WHERE account_hash = ? AND tenant_id = ? AND branch_id = ? AND claim_id = ?
  `);

  function write(operation) {
    db.exec('SAVEPOINT solve_max_registry_write');
    try {
      const result = operation();
      db.exec('RELEASE solve_max_registry_write');
      return result;
    } catch (error) {
      db.exec('ROLLBACK TO solve_max_registry_write; RELEASE solve_max_registry_write');
      throw error;
    }
  }

  return {
    forBranch(tenantId, branchId) {
      tenantId = identifier(tenantId);
      branchId = identifier(branchId);
      return {
        claimAccount(accountId, { primary = false } = {}) {
          const hash = hashAccount(accountId);
          const claim = randomUUID();
          const created = write(() => {
            const inserted = save.run(hash, tenantId, branchId, claim).changes;
            const owner = find.get(hash);
            if (owner.tenantId !== tenantId || owner.branchId !== branchId) {
              throw new RequestError(409, 'Этот аккаунт MAX уже подключён к другому филиалу.', 'MAX_ACCOUNT_ALREADY_BOUND');
            }
            if (primary) mirrorPrimary.run(hash, tenantId, branchId, owner.claimId);
            return inserted;
          });
          return () => {
            if (created) write(() => {
              rollbackLegacy.run(hash, tenantId, branchId, claim);
              rollback.run(hash, tenantId, branchId, claim);
            });
          };
        },
        releaseAccount(accountId) {
          const hash = hashAccount(accountId);
          write(() => {
            removeLegacy.run(hash, tenantId, branchId);
            remove.run(hash, tenantId, branchId);
          });
        },
        reconcileAccounts(accountIds) {
          const active = new Set(accountIds.map(hashAccount));
          write(() => {
            for (const { hash } of findBranch.all(tenantId, branchId)) {
              if (!active.has(hash)) {
                removeLegacy.run(hash, tenantId, branchId);
                remove.run(hash, tenantId, branchId);
              }
            }
          });
        },
      };
    },
  };
}
