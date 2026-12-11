import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { RequestError } from './orders.mjs';

const tokenPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const profilePattern = /^[1-9]\d{0,31}$/;
const chatPattern = /^[A-Za-z0-9_:@.~-]{1,160}$/;
const tenMinutes = 10 * 60_000;
const sendReservationTtlMs = 24 * 60 * 60_000;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const isToken = (value) => typeof value === 'string' && tokenPattern.test(value);

function parseKey(value) {
  if (Buffer.isBuffer(value) && value.length === 32) return Buffer.from(value);
  if (typeof value === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(value)) {
    const key = Buffer.from(value, 'base64');
    if (key.toString('base64') === value) return key;
  }
  throw new Error('Avito storage requires a 32-byte encryption key encoded in Base64');
}

function sameDigest(left, right) {
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

function bindingDTO(row) {
  return row ? { tenantId: row.tenant_id, branchId: row.branch_id, userId: row.user_id, sessionHash: row.session_hash,
    ...(row.target_connection_id && { connectionId: row.target_connection_id }) } : null;
}

function connectionDTO(row) {
  return row ? {
    id: row.webhook_id, tenantId: row.tenant_id, branchId: row.branch_id, userId: row.user_id,
    profileId: row.profile_id, status: row.status, connectedAt: row.connected_at == null ? null : new Date(row.connected_at).toISOString(),
    ...(row.display_name && { displayName: row.display_name }),
  } : null;
}

export function createAvitoStore(db, { encryptionKey, clock = Date.now, stateTtlMs = tenMinutes }) {
  const key = parseKey(encryptionKey);
  const webhookKey = createHmac('sha256', key).update('solve.avito.webhook.key.v1').digest();
  if (!Number.isSafeInteger(stateTtlMs) || stateTtlMs <= 0 || stateTtlMs > tenMinutes) {
    throw new Error('Avito authorization state must expire within 10 minutes');
  }
  const primaryTable = 'platform_avito_connections';
  const additionalTable = 'platform_avito_additional_connections';
  const connectionFields = `attempt_id, webhook_id, webhook_hash, tenant_id, branch_id, user_id, profile_id,
    status, tokens, expires_at, connected_at, display_name, webhook_nonce`;
  const connectionSchema = `(
    attempt_id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL, webhook_hash TEXT NOT NULL,
    tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL, user_id TEXT NOT NULL, profile_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'active')), tokens TEXT NOT NULL,
    expires_at INTEGER, connected_at INTEGER, display_name TEXT, webhook_nonce TEXT,
    CHECK ((status = 'pending' AND expires_at IS NOT NULL AND connected_at IS NULL)
        OR (status = 'active' AND expires_at IS NULL AND connected_at IS NOT NULL))
  )`;
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_avito_oauth_states (
      state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, session_hash TEXT,
      tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL,
      target_connection_id TEXT,
      UNIQUE (tenant_id, branch_id, user_id, browser_hash)
    );
    CREATE INDEX IF NOT EXISTS platform_avito_oauth_expires ON platform_avito_oauth_states(expires_at);
    CREATE TABLE IF NOT EXISTS ${primaryTable} ${connectionSchema};
    CREATE TABLE IF NOT EXISTS ${additionalTable} ${connectionSchema};
    CREATE UNIQUE INDEX IF NOT EXISTS ${primaryTable}_branch ON ${primaryTable} (tenant_id, branch_id, status);
    CREATE INDEX IF NOT EXISTS ${additionalTable}_branch ON ${additionalTable} (tenant_id, branch_id, status);
    CREATE TABLE IF NOT EXISTS platform_avito_profile_owners (
      profile_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL, connection_id TEXT
    );
    INSERT INTO platform_avito_profile_owners (profile_id, tenant_id, branch_id)
      SELECT profile_id, tenant_id, branch_id FROM platform_avito_connections WHERE status = 'active'
      ON CONFLICT (profile_id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS platform_avito_messenger_events (
      tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL, profile_id TEXT NOT NULL,
      event_id TEXT NOT NULL, payload TEXT NOT NULL, received_at INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, branch_id, profile_id, event_id)
    );
    CREATE INDEX IF NOT EXISTS platform_avito_events_scope
      ON platform_avito_messenger_events (tenant_id, branch_id, profile_id, received_at DESC);
    CREATE TABLE IF NOT EXISTS platform_avito_send_reservations (
      tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL, request_id TEXT NOT NULL,
      generation_id TEXT NOT NULL, chat_id TEXT NOT NULL, text_hash TEXT NOT NULL,
      message TEXT, expires_at INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, branch_id, request_id)
    );
    CREATE INDEX IF NOT EXISTS platform_avito_send_reservation_expiry
      ON platform_avito_send_reservations (expires_at);
  `);
  // The retired release still reads and writes its original one-profile table when rolling back.
  // Keep additional accounts separate and prevent either implementation from writing a duplicate profile.
  function addTextColumn(table, column) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(({ name }) => name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
    }
  }
  transact(() => {
    addTextColumn('platform_avito_oauth_states', 'target_connection_id');
    addTextColumn(primaryTable, 'display_name');
    addTextColumn(primaryTable, 'webhook_nonce');
    addTextColumn('platform_avito_profile_owners', 'connection_id');
    db.exec(`
      CREATE TEMP VIEW IF NOT EXISTS scoped_avito_accounts AS
        SELECT ${connectionFields}, '${primaryTable}' AS storage FROM ${primaryTable}
        UNION ALL SELECT ${connectionFields}, '${additionalTable}' AS storage FROM ${additionalTable};
      CREATE UNIQUE INDEX IF NOT EXISTS platform_avito_profile_connection
        ON platform_avito_profile_owners (connection_id) WHERE connection_id IS NOT NULL;
      UPDATE platform_avito_profile_owners AS p SET connection_id = (
        SELECT webhook_id FROM scoped_avito_accounts WHERE profile_id = p.profile_id AND status = 'active'
          AND tenant_id = p.tenant_id AND branch_id = p.branch_id
      ) WHERE p.connection_id IS NULL;
    `);
    for (const [table, other] of [[primaryTable, additionalTable], [additionalTable, primaryTable]]) {
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS ${table}_profile ON ${table} (profile_id, status);
        CREATE UNIQUE INDEX IF NOT EXISTS ${table}_webhook ON ${table} (webhook_id, status);
        CREATE TRIGGER IF NOT EXISTS ${table}_distinct_profile BEFORE INSERT ON ${table}
        WHEN EXISTS (SELECT 1 FROM ${other} WHERE profile_id = NEW.profile_id)
        BEGIN SELECT RAISE(ABORT, 'Avito profile has another connection record'); END;
      `);
    }
  });

  const activeState = 'WHERE state_hash = ? AND browser_hash = ? AND expires_at > ?';
  const purgeStates = db.prepare('DELETE FROM platform_avito_oauth_states WHERE expires_at <= ?');
  const putState = db.prepare(`INSERT INTO platform_avito_oauth_states
    (state_hash, browser_hash, session_hash, tenant_id, branch_id, user_id, expires_at, target_connection_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (tenant_id, branch_id, user_id, browser_hash)
    DO UPDATE SET state_hash = excluded.state_hash, session_hash = excluded.session_hash,
      expires_at = excluded.expires_at, target_connection_id = excluded.target_connection_id`);
  const findState = db.prepare(`SELECT 1 FROM platform_avito_oauth_states ${activeState}`);
  const takeState = db.prepare(`DELETE FROM platform_avito_oauth_states ${activeState}
    RETURNING tenant_id, branch_id, user_id, session_hash, target_connection_id`);
  const byProfile = db.prepare('SELECT * FROM scoped_avito_accounts WHERE profile_id = ? AND status = ?');
  const profileOwner = db.prepare('SELECT tenant_id, branch_id, connection_id FROM platform_avito_profile_owners WHERE profile_id = ?');
  const claimProfile = db.prepare(`INSERT INTO platform_avito_profile_owners (profile_id, tenant_id, branch_id, connection_id)
    VALUES (?, ?, ?, ?) ON CONFLICT (profile_id) DO UPDATE SET connection_id = excluded.connection_id
    WHERE connection_id IS NULL AND tenant_id = excluded.tenant_id AND branch_id = excluded.branch_id`);
  const byWebhook = db.prepare('SELECT * FROM scoped_avito_accounts WHERE webhook_id = ? AND status = ?');
  const pendingAttempt = db.prepare("SELECT * FROM scoped_avito_accounts WHERE attempt_id = ? AND status = 'pending' AND expires_at > ?");
  const findPending = db.prepare("SELECT storage FROM scoped_avito_accounts WHERE attempt_id = ? AND status = 'pending'");
  const primaryOccupied = db.prepare(`SELECT 1 FROM ${primaryTable} WHERE tenant_id = ? AND branch_id = ?`);
  const ownedProfile = `JOIN platform_avito_profile_owners p
    ON p.profile_id = c.profile_id AND p.tenant_id = c.tenant_id AND p.branch_id = c.branch_id`;
  const activeScope = `SELECT c.* FROM scoped_avito_accounts c ${ownedProfile}
    WHERE c.tenant_id = ? AND c.branch_id = ? AND c.status = 'active'`;
  const listActive = db.prepare(`${activeScope} ORDER BY c.connected_at, c.webhook_id`);
  const activeByConnection = db.prepare(`${activeScope} AND c.webhook_id = ?`);
  const activeByGeneration = db.prepare(`${activeScope} AND c.attempt_id = ?`);
  const activeByProfile = db.prepare(`${activeScope} AND c.profile_id = ?`);
  const writes = Object.fromEntries([primaryTable, additionalTable].map(table => [table, {
    put: db.prepare(`INSERT INTO ${table}
      (attempt_id, webhook_id, webhook_hash, tenant_id, branch_id, user_id, profile_id, status, tokens, expires_at, display_name, webhook_nonce)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`),
    purge: db.prepare(`DELETE FROM ${table} WHERE status = 'pending' AND expires_at <= ?`),
    cancel: db.prepare(`DELETE FROM ${table} WHERE attempt_id = ? AND status = 'pending'`),
    retire: db.prepare(`DELETE FROM ${table} WHERE tenant_id = ? AND branch_id = ? AND profile_id = ? AND status = ?`),
    promote: db.prepare(`UPDATE ${table} SET status = 'active', expires_at = NULL, connected_at = ?
      WHERE attempt_id = ? AND status = 'pending' RETURNING *`),
    replaceTokens: db.prepare(`UPDATE ${table} AS c SET tokens = ?
      WHERE tenant_id = ? AND branch_id = ? AND attempt_id = ? AND status = 'active' AND tokens = ?
        AND EXISTS (SELECT 1 FROM platform_avito_profile_owners p
          WHERE p.profile_id = c.profile_id AND p.tenant_id = c.tenant_id AND p.branch_id = c.branch_id)`),
  }]));
  const saveEvent = db.prepare(`INSERT INTO platform_avito_messenger_events
    (tenant_id, branch_id, profile_id, event_id, payload, received_at)
    SELECT c.tenant_id, c.branch_id, c.profile_id, ?, ?, ? FROM scoped_avito_accounts c
    ${ownedProfile}
    WHERE c.webhook_id = ? AND c.tenant_id = ? AND c.branch_id = ? AND c.profile_id = ? AND c.status = 'active'
    ON CONFLICT (tenant_id, branch_id, profile_id, event_id) DO NOTHING`);
  const recentEvents = db.prepare(`SELECT e.event_id, e.payload, e.received_at FROM scoped_avito_accounts c
    ${ownedProfile}
    JOIN platform_avito_messenger_events e ON e.tenant_id = c.tenant_id AND e.branch_id = c.branch_id AND e.profile_id = c.profile_id
    WHERE c.tenant_id = ? AND c.branch_id = ? AND c.status = 'active' AND (? IS NULL OR c.profile_id = ?)
    ORDER BY e.received_at DESC, e.rowid DESC LIMIT ?`);
  const findSendReservation = db.prepare(`SELECT generation_id, chat_id, text_hash, message
    FROM platform_avito_send_reservations WHERE tenant_id = ? AND branch_id = ? AND request_id = ?`);
  const insertSendReservation = db.prepare(`INSERT INTO platform_avito_send_reservations
    (tenant_id, branch_id, request_id, generation_id, chat_id, text_hash, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const pendingSendReservation = `WHERE tenant_id = ? AND branch_id = ? AND request_id = ?
    AND generation_id = ? AND chat_id = ? AND text_hash = ? AND message IS NULL AND expires_at > ?`;
  const finishSendReservation = db.prepare(`UPDATE platform_avito_send_reservations SET message = ? ${pendingSendReservation}`);
  const removeSendReservation = db.prepare(`DELETE FROM platform_avito_send_reservations ${pendingSendReservation}`);
  const purgeSendReservations = db.prepare('DELETE FROM platform_avito_send_reservations WHERE expires_at <= ?');

  function transact(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function issueState({ tenantId, branchId, userId, browserHash, sessionHash = null, connectionId = null }) {
    if (!isToken(browserHash) || (sessionHash !== null && !isToken(sessionHash)) ||
        (connectionId !== null && !uuidPattern.test(connectionId))) {
      throw new Error('Avito authorization bindings must be SHA-256 digests');
    }
    const state = randomBytes(32).toString('hex');
    const time = clock();
    transact(() => {
      purgeStates.run(time);
      putState.run(digest(state), browserHash, sessionHash, tenantId, branchId, userId, time + stateTtlMs, connectionId);
    });
    return state;
  }

  function hasState(state, browserHash) {
    return isToken(state) && isToken(browserHash) && Boolean(findState.get(digest(state), browserHash, clock()));
  }

  function consumeState(state, browserHash) {
    if (!isToken(state) || !isToken(browserHash)) return null;
    return bindingDTO(takeState.get(digest(state), browserHash, clock()));
  }

  const tokenPurpose = (row) => Buffer.from(JSON.stringify(['avito.tokens.v1', row.attempt_id, row.tenant_id, row.branch_id, row.profile_id]));

  function sealValue(value, purpose) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(purpose);
    const content = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), content]).toString('base64');
  }

  function openValue(value, purpose) {
    const encrypted = Buffer.from(value, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12)).setAAD(purpose);
    decipher.setAuthTag(encrypted.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8'));
  }

  function grantDTO(row) {
    if (!row) return null;
    const tokens = openValue(row.tokens, tokenPurpose(row));
    const expiresAt = tokens.expiresAt ?? (Number.isSafeInteger(tokens.expiresIn) ? row.connected_at + tokens.expiresIn * 1000 : null);
    return { id: row.attempt_id, connectionId: row.webhook_id, profileId: row.profile_id,
      ...(row.display_name && { displayName: row.display_name }), tokens: { ...tokens, expiresAt }, revision: digest(row.tokens) };
  }

  function activeGrant({ tenantId, branchId }, { connectionId, generationId, profileId } = {}) {
    if (connectionId !== undefined) return grantDTO(activeByConnection.get(tenantId, branchId, connectionId));
    if (generationId !== undefined) return grantDTO(activeByGeneration.get(tenantId, branchId, generationId));
    if (profileId !== undefined) return grantDTO(activeByProfile.get(tenantId, branchId, profileId));
    return grantDTO(listActive.get(tenantId, branchId));
  }

  function updateGrant({ tenantId, branchId }, { id, revision }, tokens) {
    const row = activeByGeneration.get(tenantId, branchId, id);
    if (!row || digest(row.tokens) !== revision) return false;
    const { accessToken, refreshToken, expiresIn } = tokens ?? {};
    const expiresAt = Number.isSafeInteger(expiresIn) ? clock() + expiresIn * 1000 : tokens?.expiresAt;
    if (typeof accessToken !== 'string' || !accessToken || typeof refreshToken !== 'string' || !refreshToken ||
        !Number.isSafeInteger(expiresAt) || expiresAt <= clock()) throw new Error('Invalid refreshed Avito tokens');
    const sealed = sealValue({ accessToken, refreshToken, ...(Number.isSafeInteger(expiresIn) && { expiresIn }), expiresAt }, tokenPurpose(row));
    return writes[row.storage].replaceTokens.run(sealed, tenantId, branchId, id, row.tokens).changes > 0;
  }

  const sendValues = ({ tenantId, branchId }, { requestId, generationId, chatId, textHash }) =>
    [tenantId, branchId, requestId, generationId, chatId, textHash];
  const sendPurpose = (values) => Buffer.from(JSON.stringify(['avito.send.v1', ...values]));
  const validSend = ({ requestId, generationId, chatId, textHash }) =>
    [requestId, generationId, chatId, textHash].every((value) => typeof value === 'string') &&
    uuidPattern.test(requestId) && uuidPattern.test(generationId) && chatPattern.test(chatId) && isToken(textHash);

  function reserveSend(binding, send) {
    if (!validSend(send)) return { status: 'conflict' };
    const values = sendValues(binding, send);
    return transact(() => {
      const { tenantId, branchId } = binding;
      const { requestId, generationId, chatId, textHash } = send;
      if (!activeByGeneration.get(tenantId, branchId, generationId)) return { status: 'conflict' };
      const now = clock();
      purgeSendReservations.run(now);
      const previous = findSendReservation.get(tenantId, branchId, requestId);
      if (previous) {
        if (previous.generation_id !== generationId || previous.chat_id !== chatId || previous.text_hash !== textHash) {
          return { status: 'conflict' };
        }
        return previous.message === null ? { status: 'pending' }
          : { status: 'sent', message: openValue(previous.message, sendPurpose(values)) };
      }
      insertSendReservation.run(...values, now + sendReservationTtlMs);
      return { status: 'reserved' };
    });
  }

  function completeSend(binding, send, message) {
    if (!validSend(send) || !message || typeof message !== 'object' || Array.isArray(message)) return false;
    const values = sendValues(binding, send);
    return transact(() => Boolean(activeByGeneration.get(binding.tenantId, binding.branchId, send.generationId)) &&
      finishSendReservation.run(sealValue(message, sendPurpose(values)), ...values, clock()).changes > 0);
  }

  function cancelSend(binding, send) {
    if (!validSend(send)) return false;
    return transact(() => Boolean(activeByGeneration.get(binding.tenantId, binding.branchId, send.generationId)) &&
      removeSendReservation.run(...sendValues(binding, send), clock()).changes > 0);
  }

  // The random URL id and a domain-separated MAC let reauthorization reuse a subscription without storing its credential.
  const webhookSecretFor = (id, tenantId, branchId, profileId, nonce) => createHmac('sha256', webhookKey)
    .update(JSON.stringify(['avito.webhook.v1', id, tenantId, branchId, profileId, ...(nonce ? [nonce] : [])])).digest('hex');

  function assertProfileOwner(profileId, tenantId, branchId) {
    const owner = profileOwner.get(profileId);
    if (owner && (owner.tenant_id !== tenantId || owner.branch_id !== branchId)) {
      throw new RequestError(409, 'Этот профиль Авито закреплён за другим филиалом.', 'AVITO_PROFILE_IN_USE');
    }
    return owner;
  }

  function beginConnection({ tenantId, branchId, userId, connectionId, profileId, displayName, tokens }) {
    if (typeof profileId !== 'string' || !profilePattern.test(profileId)) throw new Error('Invalid Avito profile id');
    if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) throw new Error('Invalid Avito tokens');
    return transact(() => {
      const time = clock();
      for (const { purge } of Object.values(writes)) purge.run(time);
      if (connectionId !== undefined && activeByConnection.get(tenantId, branchId, connectionId)?.profile_id !== profileId) {
        throw new RequestError(409, 'Выберите тот же аккаунт Авито для переподключения.', 'AVITO_RECONNECT_PROFILE_MISMATCH');
      }
      const owner = assertProfileOwner(profileId, tenantId, branchId);
      const existingAttempt = byProfile.get(profileId, 'pending');
      if (existingAttempt) {
        if (existingAttempt.tenant_id !== tenantId || existingAttempt.branch_id !== branchId) {
          throw new RequestError(409, 'Этот профиль Авито уже подключается к другому филиалу.', 'AVITO_PROFILE_IN_USE');
        }
        throw new RequestError(409, 'Подключение Авито уже выполняется. Повторите попытку позже.', 'AVITO_CONNECTION_PENDING');
      }
      const previous = activeByProfile.get(tenantId, branchId, profileId);
      const id = previous?.webhook_id ?? owner?.connection_id ?? randomUUID();
      const webhookNonce = previous ? previous.webhook_nonce : owner?.connection_id ? randomUUID() : null;
      const webhookSecret = webhookSecretFor(id, tenantId, branchId, profileId, webhookNonce);
      const name = typeof displayName === 'string' ? displayName.replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 160) : '';
      const attemptId = randomUUID();
      const sealed = sealValue(tokens, tokenPurpose({ attempt_id: attemptId, tenant_id: tenantId, branch_id: branchId, profile_id: profileId }));
      const table = previous?.storage ?? (primaryOccupied.get(tenantId, branchId) ? additionalTable : primaryTable);
      writes[table].put.run(attemptId, id, digest(webhookSecret), tenantId, branchId, userId, profileId, sealed, time + tenMinutes,
        name || previous?.display_name || null, webhookNonce);
      return { id, attemptId, webhookSecret, tenantId, branchId, userId, profileId };
    });
  }

  function activateConnection(attemptId) {
    return transact(() => {
      const time = clock();
      const pending = pendingAttempt.get(attemptId, time);
      if (!pending) return null;
      assertProfileOwner(pending.profile_id, pending.tenant_id, pending.branch_id);
      claimProfile.run(pending.profile_id, pending.tenant_id, pending.branch_id, pending.webhook_id);
      const { retire, promote } = writes[pending.storage];
      retire.run(pending.tenant_id, pending.branch_id, pending.profile_id, 'active');
      return connectionDTO(promote.get(time, attemptId));
    });
  }

  function disconnect({ tenantId, branchId }, connectionId) {
    if (typeof connectionId !== 'string' || !uuidPattern.test(connectionId)) return null;
    const row = transact(() => {
      const current = activeByConnection.get(tenantId, branchId, connectionId);
      if (!current) return null;
      const { retire } = writes[current.storage];
      retire.run(tenantId, branchId, current.profile_id, 'pending');
      retire.run(tenantId, branchId, current.profile_id, 'active');
      return current;
    });
    if (!row) return null;
    const webhookSecret = webhookSecretFor(connectionId, tenantId, branchId, row.profile_id, row.webhook_nonce);
    let tokens;
    try { tokens = grantDTO(row).tokens; } catch { /* Local disconnection also works for an unreadable grant. */ }
    return { ...connectionDTO(row), tokens,
      ...(sameDigest(row.webhook_hash, digest(webhookSecret)) && { webhookSecret }) };
  }

  function webhookConnection(id, secret, { includePending = false } = {}) {
    if (typeof id !== 'string' || !uuidPattern.test(id) || !isToken(secret)) return null;
    const expected = digest(secret);
    const active = byWebhook.get(id, 'active');
    if (active && sameDigest(active.webhook_hash, expected)) return connectionDTO(active);
    if (!includePending) return null;
    const pending = byWebhook.get(id, 'pending');
    return pending && pending.expires_at > clock() && sameDigest(pending.webhook_hash, expected) ? connectionDTO(pending) : null;
  }

  function recordEvent(connection, { eventId, payload }) {
    if (typeof eventId !== 'string' || !eventId || eventId.length > 256 || !payload || typeof payload !== 'object') {
      throw new RequestError(400, 'Не удалось прочитать событие Авито.');
    }
    const { id, tenantId, branchId, profileId } = connection;
    return saveEvent.run(eventId, JSON.stringify({ ...payload, profileId }), clock(), id, tenantId, branchId, profileId).changes > 0;
  }

  return {
    issueState, hasState, consumeState, beginConnection, activateConnection, webhookConnection, recordEvent,
    activeGrant, updateGrant, reserveSend, completeSend, cancelSend, disconnect,
    cancelConnection(attemptId) {
      const pending = findPending.get(attemptId);
      return Boolean(pending && writes[pending.storage].cancel.run(attemptId).changes > 0);
    },
    connections: ({ tenantId, branchId }) => listActive.all(tenantId, branchId).map(connectionDTO),
    connection: ({ tenantId, branchId }, id) => connectionDTO(id === undefined
      ? listActive.get(tenantId, branchId) : activeByConnection.get(tenantId, branchId, id)),
    connectionTokens({ tenantId, branchId }, id) {
      const row = id === undefined ? listActive.get(tenantId, branchId) : activeByConnection.get(tenantId, branchId, id);
      return row ? openValue(row.tokens, tokenPurpose(row)) : null;
    },
    listEvents: ({ tenantId, branchId }, limit = 50, profileId = null) => recentEvents.all(tenantId, branchId, profileId, profileId, limit).map((row) => ({
      id: row.event_id, receivedAt: new Date(row.received_at).toISOString(), payload: JSON.parse(row.payload),
    })),
  };
}
