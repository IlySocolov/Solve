import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createMaxBranchRegistry } from './max-branch-registry.mjs';

test('MAX registry isolates accounts by tenant and branch across registry instances', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const first = createMaxBranchRegistry(db);
  const second = createMaxBranchRegistry(db);
  const branchA = first.forBranch('tenant-a', 'branch-a');
  const sibling = second.forBranch('tenant-a', 'branch-b');
  const differentTenant = second.forBranch('tenant-b', 'branch-c');
  const duplicatedBranch = second.forBranch('tenant-b', 'branch-a');
  const account = 'private-provider-account-123';
  const undoFirst = branchA.claimAccount(account, { primary: true });
  const undoExisting = second.forBranch('tenant-a', 'branch-a').claimAccount(account);
  undoExisting();
  for (const other of [sibling, differentTenant, duplicatedBranch]) {
    assert.throws(() => other.claimAccount(account), { status: 409, code: 'MAX_ACCOUNT_ALREADY_BOUND' });
    other.releaseAccount(account);
  }
  branchA.claimAccount('other-account');
  assert.throws(() => duplicatedBranch.claimAccount('other-account'), { status: 409, code: 'MAX_ACCOUNT_ALREADY_BOUND' });
  const records = db.prepare('SELECT * FROM platform_max_account_claims').all();
  assert.equal(records.length, 2);
  assert.match(records[0].account_hash, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(records).includes(account), false);
  branchA.releaseAccount(account);
  branchA.claimAccount(account);
  undoFirst();
  assert.throws(() => sibling.claimAccount(account), { status: 409, code: 'MAX_ACCOUNT_ALREADY_BOUND' });
  branchA.releaseAccount(account);
  const undoNew = sibling.claimAccount(account);
  undoNew();
  differentTenant.claimAccount(account);
  assert.throws(() => sibling.claimAccount(account), { status: 409, code: 'MAX_ACCOUNT_ALREADY_BOUND' });
  sibling.claimAccount('uncommitted-other-account');
  sibling.reconcileAccounts([]);
  branchA.claimAccount('uncommitted-other-account');
  assert.throws(() => sibling.claimAccount(account), { code: 'MAX_ACCOUNT_ALREADY_BOUND' });
});

test('MAX registry imports old claims and preserves extra accounts through legacy cleanup', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE platform_max_branch_claims (
      account_hash TEXT PRIMARY KEY NOT NULL, tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL UNIQUE, claim_id TEXT NOT NULL
    );
    INSERT INTO platform_max_branch_claims VALUES ('existing-legacy-claim-hash', 'company', 'branch', 'legacy-claim-id');
  `);
  const registry = createMaxBranchRegistry(db);
  const account = 'extra-provider-account';
  const current = registry.forBranch('company', 'branch');
  const other = registry.forBranch('company', 'other');
  assert.equal(db.prepare('SELECT claim_id FROM platform_max_account_claims WHERE account_hash = ?')
    .get('existing-legacy-claim-hash').claim_id, 'legacy-claim-id');
  current.claimAccount(account);
  const extra = db.prepare('SELECT account_hash, claim_id FROM platform_max_account_claims WHERE claim_id != ?').get('legacy-claim-id');
  db.prepare('DELETE FROM platform_max_branch_claims WHERE tenant_id = ? AND branch_id = ?').run('company', 'branch');
  assert.equal(db.prepare('SELECT count(*) AS total FROM platform_max_account_claims').get().total, 1);
  const oldInsert = db.prepare(`INSERT INTO platform_max_branch_claims (account_hash, tenant_id, branch_id, claim_id)
    VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`);
  assert.equal(oldInsert.run(extra.account_hash, 'company', 'other', 'stale-worker').changes, 0);
  assert.throws(() => other.claimAccount(account), { code: 'MAX_ACCOUNT_ALREADY_BOUND' });
  current.reconcileAccounts([account]);
  assert.throws(() => other.claimAccount(account), { code: 'MAX_ACCOUNT_ALREADY_BOUND' });
  current.releaseAccount(account);
  assert.doesNotThrow(() => other.claimAccount(account));
});
