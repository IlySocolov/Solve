import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createAvitoStore } from './avito-store.mjs';

const tokens = { accessToken: 'example-initial-access', refreshToken: 'example-initial-refresh', expiresIn: 3600 };
const refreshed = { accessToken: 'example-new-access', refreshToken: 'example-new-refresh', expiresIn: 7200 };
const branch = { tenantId: 'company', branchId: 'branch', userId: 'owner' };
const other = { tenantId: 'another-company', branchId: 'another-branch', userId: 'another-owner' };
const textHash = (text) => createHash('sha256').update(text).digest('hex');

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  const encryptionKey = randomBytes(32);
  let time = Date.UTC(2026, 11, 6);
  const open = () => createAvitoStore(db, { encryptionKey, clock: () => time });
  const store = open();
  const connect = (binding, profileId) => {
    const pending = store.beginConnection({ ...binding, profileId, tokens });
    store.activateConnection(pending.attemptId);
    return pending;
  };
  t.after(() => db.close());
  return { db, open, store, connect, now: () => time, advance: (delta) => { time += delta; } };
}

test('active grants are scoped, encrypted and updated by generation and revision', (t) => {
  const { db, open, store, connect, now } = fixture(t);
  const first = connect(branch, '101');
  const previous = store.activeGrant(branch);
  assert.equal(previous.id, first.attemptId);
  assert.equal(previous.profileId, '101');
  assert.deepEqual(previous.tokens, { ...tokens, expiresAt: now() + 3600_000 });
  assert.equal(store.activeGrant(other), null);
  assert.equal(store.activeGrant({ ...branch, tenantId: other.tenantId }), null);
  assert.equal(store.updateGrant(other, previous, refreshed), false);

  const anotherStore = open();
  assert.equal(anotherStore.updateGrant(branch, previous, refreshed), true);
  assert.equal(store.updateGrant(branch, previous, tokens), false);
  const current = store.activeGrant(branch);
  assert.notEqual(current.revision, previous.revision);
  assert.deepEqual(current.tokens, { ...refreshed, expiresAt: now() + 7200_000 });
  assert.ok(!db.prepare('SELECT tokens FROM platform_avito_connections').get().tokens.includes(refreshed.accessToken));

  const second = connect(branch, '101');
  assert.equal(second.id, first.id);
  assert.notEqual(second.attemptId, first.attemptId);
  assert.equal(store.updateGrant(branch, current, refreshed), false);
  assert.equal(store.activeGrant(branch).id, second.attemptId);
});

test('send reservations deduplicate across callers, isolate branches and survive reconnect work', (t) => {
  const { db, open, store, connect } = fixture(t);
  const first = connect(branch, '101');
  const otherConnection = connect(other, '202');
  const requestId = randomUUID();
  const send = { generationId: first.attemptId, chatId: 'chat-1', requestId, textHash: textHash('Example message') };
  const anotherStore = open();
  assert.deepEqual(store.reserveSend(branch, send), { status: 'reserved' });
  assert.deepEqual(anotherStore.reserveSend(branch, send), { status: 'pending' });
  assert.deepEqual(anotherStore.reserveSend(branch, { ...send, chatId: 'chat-2' }), { status: 'conflict' });
  assert.deepEqual(anotherStore.reserveSend(branch, { ...send, textHash: textHash('Different text') }), { status: 'conflict' });
  assert.deepEqual(anotherStore.reserveSend(other, send), { status: 'conflict' });
  assert.deepEqual(anotherStore.reserveSend(other, { ...send, generationId: otherConnection.attemptId }), { status: 'reserved' });

  const message = { id: 'provided-message-id', text: 'Example message' };
  assert.equal(anotherStore.completeSend(other, send, message), false);
  assert.equal(anotherStore.completeSend(branch, send, message), true);
  assert.equal(store.completeSend(branch, send, message), false);
  assert.equal(store.cancelSend(branch, send), false);
  assert.deepEqual(store.reserveSend(branch, send), { status: 'sent', message });
  const encrypted = db.prepare('SELECT message FROM platform_avito_send_reservations WHERE tenant_id = ?').get(branch.tenantId).message;
  assert.ok(!encrypted.includes(message.text) && !encrypted.includes(message.id));

  const second = connect(branch, '101');
  assert.deepEqual(store.reserveSend(branch, send), { status: 'conflict' });
  assert.deepEqual(store.reserveSend(branch, { ...send, generationId: second.attemptId }), { status: 'conflict' });
});

test('a known rejection can free a pending reservation and ambiguous sends expire after a day', (t) => {
  const { store, connect, advance } = fixture(t);
  const { attemptId: generationId } = connect(branch, '101');
  const send = { generationId, chatId: 'chat-1', requestId: randomUUID(), textHash: textHash('Example message') };
  assert.deepEqual(store.reserveSend(branch, send), { status: 'reserved' });
  assert.equal(store.cancelSend(branch, { ...send, chatId: 'other-chat' }), false);
  assert.equal(store.cancelSend(branch, send), true);
  assert.deepEqual(store.reserveSend(branch, send), { status: 'reserved' });
  advance(23 * 60 * 60_000);
  assert.deepEqual(store.reserveSend(branch, send), { status: 'pending' });
  advance(60 * 60_000);
  assert.equal(store.completeSend(branch, send, { id: 'late-id' }), false);
  assert.deepEqual(store.reserveSend(branch, send), { status: 'reserved' });
});

test('a legacy Avito connection migrates without changing its credentials or rollback table', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const key = randomBytes(32);
  const now = Date.UTC(2026, 11, 6);
  const originalId = randomUUID();
  const originalGeneration = randomUUID();
  db.exec(`
    CREATE TABLE platform_avito_connections (
      attempt_id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL, webhook_hash TEXT NOT NULL,
      tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL, user_id TEXT NOT NULL, profile_id TEXT NOT NULL,
      status TEXT NOT NULL, tokens TEXT NOT NULL, expires_at INTEGER, connected_at INTEGER
    );
    CREATE UNIQUE INDEX platform_avito_connections_branch ON platform_avito_connections (tenant_id, branch_id, status);
  `);
  const nonce = randomBytes(12);
  const purpose = Buffer.from(JSON.stringify(['avito.tokens.v1', originalGeneration, branch.tenantId, branch.branchId, '101']));
  const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(purpose);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(tokens)), cipher.final()]);
  const sealed = Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64');
  db.prepare('INSERT INTO platform_avito_connections VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(originalGeneration, originalId, '0'.repeat(64), branch.tenantId, branch.branchId, branch.userId, '101', 'active', sealed, null, now);

  const store = createAvitoStore(db, { encryptionKey: key, clock: () => now });
  const first = store.activeGrant(branch, { connectionId: originalId });
  assert.equal(first.id, originalGeneration);
  assert.deepEqual(first.tokens, { ...tokens, expiresAt: now + 3600_000 });
  const addition = store.beginConnection({ ...branch, profileId: '202', tokens: refreshed });
  store.activateConnection(addition.attemptId);
  assert.deepEqual(store.connections(branch).map(({ id }) => id).sort(), [originalId, addition.id].sort());
  assert.equal(db.prepare("SELECT count(*) AS total FROM platform_avito_connections WHERE status = 'active'").get().total, 1);
  assert.equal(db.prepare("SELECT count(*) AS total FROM platform_avito_additional_connections WHERE status = 'active'").get().total, 1);
  assert.equal(db.prepare('SELECT tokens FROM platform_avito_connections WHERE webhook_id = ?').get(originalId).tokens, sealed);
  assert.throws(() => db.prepare(`INSERT INTO platform_avito_connections
    (attempt_id, webhook_id, webhook_hash, tenant_id, branch_id, user_id, profile_id, status, tokens, expires_at)
    VALUES (?,?,?,?,?,?,?,'pending',?,?)`)
    .run(randomUUID(), randomUUID(), '0'.repeat(64), branch.tenantId, branch.branchId, branch.userId, '202', sealed, now + 60_000),
  /Avito profile has another connection record/);
  db.exec('SAVEPOINT simulate_previous_release');
  db.prepare("DELETE FROM platform_avito_connections WHERE tenant_id = ? AND branch_id = ? AND status = 'active'")
    .run(branch.tenantId, branch.branchId);
  assert.equal(store.activeGrant(branch, { connectionId: addition.id }).profileId, '202');
  db.exec('ROLLBACK TO simulate_previous_release; RELEASE simulate_previous_release');
  assert.equal(store.activeGrant(branch, { connectionId: originalId }).profileId, '101');
});

test('disconnecting Avito releases one webhook and re-adding rotates its secret while keeping the account id', (t) => {
  const { db, store, connect } = fixture(t);
  const first = connect(branch, '101');
  const second = connect(branch, '202');
  const pending = store.beginConnection({ ...branch, profileId: '101', connectionId: first.id, tokens: refreshed });
  assert.equal(store.disconnect(other, first.id), null);
  const detached = store.disconnect(branch, first.id);
  assert.equal(detached.id, first.id);
  assert.equal(detached.webhookSecret, first.webhookSecret);
  assert.equal(store.webhookConnection(first.id, first.webhookSecret), null);
  assert.equal(store.activateConnection(pending.attemptId), null);
  assert.deepEqual(store.connections(branch).map(({ id }) => id), [second.id]);
  assert.equal(store.activeGrant(branch, { connectionId: second.id }).id, second.attemptId);
  assert.throws(() => connect(other, '101'), { code: 'AVITO_PROFILE_IN_USE' });
  assert.equal(db.prepare('SELECT connection_id FROM platform_avito_profile_owners WHERE profile_id = ?').get('101').connection_id, first.id);
  const restored = connect(branch, '101');
  assert.equal(restored.id, first.id);
  assert.notEqual(restored.webhookSecret, first.webhookSecret);
  assert.equal(store.webhookConnection(first.id, first.webhookSecret), null);
  assert.equal(store.webhookConnection(restored.id, restored.webhookSecret).profileId, '101');
});
