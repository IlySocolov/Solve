import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { RequestError } from './orders.mjs';
import {
  createServiceMessenger, maxAccountConnectionId, maxAttachmentName, maxAttachmentType, normalizeMaxConversation, normalizeMaxMessage,
} from './service-messenger.mjs';

const retryDelays = [1000, 2000, 5000, 10000, 30000];
const maxStagedCharacters = 2_000_000;
const unavailable = 'Не удалось подключиться к MAX. Попробуйте ещё раз.';
const invalidSession = 'Вход в MAX истёк. Подключите аккаунт заново.';
const invalidStorage = 'Не удалось прочитать подключение MAX. Подключите аккаунт заново.';
const expiredQr = 'Время входа в MAX истекло. Получите новый QR-код.';
const interruptedQr = 'Подключение было прервано. Получите новый QR-код.';
const pendingRelease = 'Не удалось завершить отключение аккаунта MAX. Попробуйте ещё раз.';
const reportedFailures = new Set([
  'socket_closed', 'socket_error', 'handshake_timeout', 'heartbeat_timeout', 'heartbeat_rejected', 'request_timeout',
  'invalid_frame', 'sync_stop', 'session_expired',
]);
const startupExchangeEvents = new Set(['request', 'reply', 'reject']);
const startupOpcodes = new Set([6, 19, 32, 49, 75]);
const accountClaimErrors = new Map([
  ['MAX_ACCOUNT_ALREADY_BOUND', 'Этот аккаунт MAX уже подключён к другому филиалу.'],
  ['MAX_ACCOUNT_ALREADY_CONNECTED', 'Этот аккаунт MAX уже подключён к филиалу. Чтобы добавить ещё один, отсканируйте QR-код в другом аккаунте.'],
  ['MAX_WRONG_ACCOUNT', 'Отсканируйте QR-код в том же аккаунте MAX.'],
]);
const maxAttachmentBytes = 8 * 1024 * 1024;
const maxAttachmentEncodedLength = Math.ceil(maxAttachmentBytes / 3) * 4;
const maxSendErrors = new Map([
  ['MAX_MESSAGE_INVALID', [400, 'Проверьте текст сообщения MAX.']],
  ['MAX_ATTACHMENT_INVALID', [400, 'Проверьте файл для отправки в MAX.']],
  ['MAX_UPLOAD_FAILED', [502, 'MAX не принял файл для отправки.']],
  ['MAX_CONVERSATION_UNKNOWN', [409, 'Переписка больше недоступна для отправки в MAX.']],
  ['MAX_SEND_REJECTED', [422, 'MAX отклонил сообщение.']],
  ['MAX_SEND_UNAVAILABLE', [409, 'Подключение MAX сейчас недоступно. Дождитесь восстановления связи.']],
  ['MAX_SEND_ACCESS_CHANGED', [403, 'Доступ к отправке изменился. Откройте переписку заново.']],
  ['MAX_SEND_UNCERTAIN', [409, 'MAX не подтвердил отправку. Проверьте переписку, прежде чем отправлять сообщение снова.']],
  ['MAX_WORKER_UNAVAILABLE', [503, 'Подключение MAX ещё восстанавливается. Попробуйте позже.']],
]);

function sendError(code) {
  const [status, message] = maxSendErrors.get(code);
  return new RequestError(status, message, code);
}

function outgoingMessage(input) {
  const requestId = typeof input?.requestId === 'string' ? input.requestId.toLowerCase() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)) {
    throw new RequestError(400, 'Не удалось определить запрос отправки. Откройте переписку заново.');
  }
  const source = input.text ?? '';
  if (typeof source !== 'string' || source.length > 4000 || source.includes('\0')) {
    throw new RequestError(400, 'Текст сообщения должен содержать не более 4000 символов.');
  }
  const text = source.trim();
  let attachment;
  if (input.attachment !== undefined && input.attachment !== null) {
    const { name: fileName, type: mime, base64 } = input.attachment;
    const name = maxAttachmentName(fileName);
    const type = maxAttachmentType(mime);
    if (!name || !type || typeof base64 !== 'string' || !base64.length || base64.length % 4) {
      throw new RequestError(400, 'Проверьте файл для отправки в MAX.');
    }
    if (base64.length > maxAttachmentEncodedLength) {
      throw new RequestError(413, 'Размер файла не должен превышать 8 МБ.');
    }
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length > maxAttachmentBytes) throw new RequestError(413, 'Размер файла не должен превышать 8 МБ.');
    if (!bytes.length || bytes.toString('base64') !== base64) {
      throw new RequestError(400, 'Не удалось прочитать файл для отправки в MAX.');
    }
    attachment = { name, type, bytes };
  }
  if (!text && !attachment) throw new RequestError(400, 'Напишите сообщение или прикрепите файл.');
  const hash = createHash('sha256').update(JSON.stringify([text, attachment?.name, attachment?.type]));
  if (attachment) hash.update(attachment.bytes);
  return { requestId, text, attachment, fingerprint: hash.digest('hex') };
}

function readKey(path) {
  const key = readFileSync(path);
  if (key.length !== 32) throw new Error('Invalid MAX storage key');
  return key;
}

function fileKey(path, create) {
  try {
    return readKey(path);
  } catch (error) {
    if (!create || error.code !== 'ENOENT') throw error;
  }
  const key = randomBytes(32);
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, key, { flag: 'wx', mode: 0o600, flush: true });
  try {
    linkSync(temporary, path);
    return key;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return readKey(path);
  } finally {
    unlinkSync(temporary);
  }
}

function sessionValue(value) {
  if (typeof value?.token !== 'string' || value.token.length > 8192 || !value.token.trim()
      || typeof value.device !== 'string'
      || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value.device)) {
    throw new Error('Invalid MAX session');
  }
  return { token: value.token, device: value.device };
}

function accountValue(value) {
  const id = typeof value?.id === 'string' ? value.id.trim() : '';
  if (!id || id.length > 160 || /[\u0000-\u001f]/u.test(id)) throw new Error('Invalid MAX account');
  const name = typeof value.name === 'string' ? value.name.slice(0, 240).trim() : '';
  return { id, name: name || 'Рабочий аккаунт MAX' };
}

function actorId(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 500) {
    throw new RequestError(403, 'Для подключения MAX нужны права управления филиалом.');
  }
  return value;
}

function qrValue(value, deadline) {
  if (typeof value?.url !== 'string' || value.url.length > 2048
      || !Number.isSafeInteger(value.expiresAt)) return null;
  const url = URL.parse(value.url);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port
      || !['max.ru', 'oneme.ru'].some((host) => url.hostname === host || url.hostname.endsWith('.' + host))) return null;
  const expiresAt = Math.min(value.expiresAt, deadline);
  return expiresAt > Date.now() ? { qrUrl: url.href, expiresAt } : null;
}

export function createServiceMaxConnection(db, databasePath, {
  messenger = createServiceMessenger(db),
  connectMax,
  maximumAttemptMs = 180_000,
  reconnectDelays = retryDelays,
  mayOperate = () => true,
  maySync = () => true,
  claimAccount = () => {},
  releaseAccount = () => {},
  reconcileAccounts = () => {},
  onConnectionFailure = () => {},
} = {}) {
  const database = databasePath === ':memory:' ? null : resolve(databasePath);
  const secretPath = database && join(dirname(database), `.${basename(database)}.solve-max.key`);
  const memoryKey = secretPath ? null : randomBytes(32);
  const key = (create = false) => memoryKey ?? fileKey(secretPath, create);
  const associatedData = (accountId) => Buffer.from(JSON.stringify(['solve-max-v1', database, accountId]));
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_max_connection (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      account_id TEXT NOT NULL, account_name TEXT NOT NULL, encrypted_session TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_max_connections (
      account_id TEXT PRIMARY KEY NOT NULL, account_name TEXT NOT NULL, encrypted_session TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_messenger_max_sends (
      request_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES service_messenger_conversations(id),
      fingerprint TEXT NOT NULL, client_id INTEGER NOT NULL UNIQUE,
      message_id TEXT, failure TEXT
    );
    CREATE TABLE IF NOT EXISTS service_max_pending_releases (account_id TEXT PRIMARY KEY NOT NULL);
  `);
  const accountColumns = 'account_id AS accountId, account_name AS accountName, encrypted_session AS encryptedSession';
  const selectPrimary = db.prepare(`SELECT ${accountColumns} FROM service_max_connection WHERE singleton = 1`);
  const selectExtra = db.prepare(`SELECT ${accountColumns} FROM service_max_connections WHERE account_id = ?`);
  const allExtra = db.prepare(`SELECT ${accountColumns} FROM service_max_connections ORDER BY account_name, account_id`);
  const savePrimary = db.prepare(`
    INSERT INTO service_max_connection (singleton, account_id, account_name, encrypted_session) VALUES (1, ?, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET account_name = excluded.account_name, encrypted_session = excluded.encrypted_session
    WHERE service_max_connection.account_id = excluded.account_id
  `);
  const saveExtra = db.prepare(`
    INSERT INTO service_max_connections (account_id, account_name, encrypted_session) VALUES (?, ?, ?)
    ON CONFLICT(account_id) DO UPDATE SET account_name = excluded.account_name, encrypted_session = excluded.encrypted_session
  `);
  const removePrimary = db.prepare('DELETE FROM service_max_connection WHERE account_id = ?');
  const removeExtra = db.prepare('DELETE FROM service_max_connections WHERE account_id = ?');
  const sentRequest = db.prepare(`
    SELECT conversation_id AS conversationId, fingerprint, message_id AS messageId, failure
    FROM service_messenger_max_sends WHERE request_id = ?
  `);
  const reserveRequest = db.prepare(`
    INSERT INTO service_messenger_max_sends (request_id, conversation_id, fingerprint, client_id)
    VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING
  `);
  const acknowledgeRequest = db.prepare('UPDATE service_messenger_max_sends SET message_id = ? WHERE request_id = ?');
  const rejectRequest = db.prepare('UPDATE service_messenger_max_sends SET failure = ? WHERE request_id = ?');
  const queueRelease = db.prepare('INSERT OR IGNORE INTO service_max_pending_releases (account_id) VALUES (?)');
  const releases = db.prepare('SELECT account_id AS accountId FROM service_max_pending_releases');
  const clearRelease = db.prepare('DELETE FROM service_max_pending_releases WHERE account_id = ?');
  const sendsInProgress = new Set();
  const sessions = new Map();
  const lastReportedFailure = new Map();
  let pairing;
  let latestPairing = { status: 'idle' };
  let reconciled = false;
  let stopped = false;

  function allAccounts() {
    const primary = selectPrimary.get();
    // The previous release can manage the primary slot during rollback.
    return [...(primary ? [primary] : []), ...allExtra.all().filter((row) => row.accountId !== primary?.accountId)];
  }

  function storedAccount(accountId) {
    if (accountId === undefined) return undefined;
    const primary = selectPrimary.get();
    return primary?.accountId === accountId ? primary : selectExtra.get(accountId);
  }

  function isPrimary(accountId) {
    const primary = selectPrimary.get();
    return primary ? primary.accountId === accountId : !selectExtra.get(accountId);
  }

  function saveAccount(account, session) {
    const save = isPrimary(account.id) ? savePrimary : saveExtra;
    save.run(account.id, account.name, encrypt(account.id, session));
  }

  function encrypt(accountId, session) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key(true), iv);
    cipher.setAAD(associatedData(accountId));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(session), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
  }

  function decrypt(row) {
    const sealed = Buffer.from(row.encryptedSession, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key(), sealed.subarray(0, 12));
    decipher.setAAD(associatedData(row.accountId));
    decipher.setAuthTag(sealed.subarray(12, 28));
    const plain = Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
    return sessionValue(JSON.parse(plain.toString('utf8')));
  }

  function transact(operation) {
    db.exec('SAVEPOINT solve_max_connection_write');
    try {
      operation();
      db.exec('RELEASE solve_max_connection_write');
    } catch (error) {
      db.exec('ROLLBACK TO solve_max_connection_write; RELEASE solve_max_connection_write');
      throw error;
    }
  }

  function workerOwnsAccounts() {
    if (stopped) return false;
    try { return Boolean(mayOperate()); }
    catch { return false; }
  }

  function canSync() {
    try { return maySync() === true; }
    catch { return false; }
  }

  function startupDiagnostic(startup) {
    const { elapsedMs, events } = startup ?? {};
    if (!Number.isInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > 60_000 || !Array.isArray(events)) return;
    const timeline = [];
    for (const entry of events.slice(0, 18)) {
      const { event, ms, opcode, seq } = entry ?? {};
      if (!Number.isInteger(ms) || ms < 0 || ms > elapsedMs) continue;
      if (event === 'open') {
        timeline.push({ event, ms });
      } else if (event === 'provider_reconnect' && opcode === 3) {
        timeline.push({ event, ms, opcode });
      } else if (startupExchangeEvents.has(event) && startupOpcodes.has(opcode) &&
          Number.isInteger(seq) && seq >= 0 && seq <= 32767) {
        timeline.push({ event, ms, opcode, seq });
      }
    }
    return { elapsedMs, events: timeline };
  }

  function reportFailure(error) {
    const cause = error?.closeCause;
    const reason = error?.code === 'MAX_SESSION_EXPIRED' ? 'session_expired' : cause?.reason;
    if (!reportedFailures.has(reason)) return;
    const now = Date.now();
    const last = lastReportedFailure.get(reason);
    if (last !== undefined && now - last < 60_000) return;
    lastReportedFailure.set(reason, now);
    const { closeCode, opcode } = cause ?? {};
    try {
      const startup = startupDiagnostic(cause?.startup);
      onConnectionFailure({ reason,
        ...(Number.isInteger(closeCode) && closeCode >= 1000 && closeCode <= 4999 && { closeCode }),
        ...(Number.isInteger(opcode) && opcode >= 0 && opcode <= 32767 && { opcode }),
        ...(startup && { startup }),
      });
    } catch { /* Diagnostics do not affect connection recovery. */ }
  }

  function finishReleases() {
    try {
      for (const { accountId } of releases.all()) {
        releaseAccount(accountId);
        clearRelease.run(accountId);
      }
      return true;
    } catch { return false; }
  }

  function repeatSend(id, outgoing, previous) {
    if (previous.conversationId !== id || previous.fingerprint !== outgoing.fingerprint) {
      throw new RequestError(409, 'Запрос отправки уже использован для другого сообщения.', 'MAX_SEND_REQUEST_CONFLICT');
    }
    if (previous.messageId) {
      const message = messenger.maxMessage(id, previous.messageId);
      if (message) return { message };
    }
    if (sendsInProgress.has(outgoing.requestId)) {
      throw new RequestError(409, 'MAX ещё обрабатывает отправку. Подождите подтверждения.', 'MAX_SEND_PENDING');
    }
    throw sendError(previous.failure ?? 'MAX_SEND_UNCERTAIN');
  }

  function createSession(accountId, onPaired) {
    const clientSessionId = BigInt(Date.now());
    let state = { status: 'idle' };
    let active;
    let timer;
    let reconnectCount = 0;
    let restored = false;
    let closed = false;
    const inFlight = new Set();
    const select = () => storedAccount(accountId);

    function view(actor) {
      checkOwnership();
      if (!active?.attemptId || active.account || actor !== active.actor) return { ...state };
      const qr = active.qr?.expiresAt > Date.now() ? active.qr : null;
      return { ...state, attemptId: active.attemptId, ...(qr ?? {}) };
    }

    function stopActive() {
      const operation = active;
      active = undefined;
      if (!operation) return;
      if (accountId) messenger.setMaxSendAvailable(accountId, false);
      clearTimeout(operation.timeout);
      operation.controller.abort();
      operation.staged.length = 0;
      operation.qr = undefined;
      operation.session = undefined;
    }

    function showError(error, code) {
      const accountName = select()?.accountName;
      if (accountId && accountName) messenger.setMaxSendUnavailable(accountId);
      state = { status: 'error', ...(accountName ? { accountName } : {}), error, ...(code ? { code } : {}) };
    }

    function clearReconnect() {
      clearTimeout(timer);
      timer = undefined;
      reconnectCount = 0;
    }

    function suspend() {
      if (closed) return;
      const pairing = Boolean(active?.attemptId && !active.account);
      clearReconnect();
      stopActive();
      restored = false;
      const accountName = select()?.accountName;
      if (accountName) state = { status: 'reconnecting', accountName };
      else if (pairing) state = { status: 'error', error: interruptedQr };
      else if (state.status !== 'error') state = { status: 'idle' };
    }

    function checkOwnership() {
      if (closed) return false;
      if (workerOwnsAccounts()) return true;
      suspend();
      return false;
    }

    function pauseSync() {
      clearReconnect();
      restored = false;
      if (accountId && active?.account) messenger.setMaxSendAvailable(accountId, false);
      if (inFlight.size || (active?.attemptId && !active.account)) return;
      stopActive();
      const accountName = select()?.accountName;
      if (accountName && state.status !== 'error') state = { status: 'connected', accountName };
    }

    function resume() {
      if (!checkOwnership() || !canSync() || active || timer) return;
      const row = select();
      if (!row) return;
      let saved;
      try {
        saved = decrypt(row);
      } catch {
        showError(invalidStorage);
        return;
      }
      try {
        claimAccount(row.accountId, { primary: isPrimary(row.accountId) });
      } catch (error) {
        const message = accountClaimErrors.get(error?.code);
        if (error?.code === 'MAX_ACCOUNT_ALREADY_BOUND') messenger.disconnectMaxAccount(row.accountId);
        showError(message ?? unavailable, message && error.code);
        if (!message) restored = false;
        return;
      }
      messenger.setMaxSendAvailable(row.accountId, false);
      launch({ expected: row.accountId }, saved, { status: 'reconnecting', accountName: row.accountName });
    }

    function scheduleReconnect() {
      const row = select();
      if (!row) return showError(unavailable);
      state = { status: 'reconnecting', accountName: row.accountName };
      const delay = reconnectDelays[Math.min(reconnectCount, reconnectDelays.length - 1)] ?? retryDelays.at(-1);
      reconnectCount += 1;
      timer = setTimeout(() => {
        timer = undefined;
        resume();
      }, delay);
      timer.unref();
    }

    function failed(operation, error) {
      if (active !== operation || !checkOwnership()) return;
      if (operation.account || operation.expected) reportFailure(error);
      stopActive();
      const claimError = accountClaimErrors.get(error?.code);
      if (claimError) showError(claimError, error.code);
      else if (error?.code === 'MAX_SESSION_EXPIRED') showError(invalidSession);
      else if (error?.code === 'MAX_QR_EXPIRED') showError(expiredQr);
      else if (error?.code === 'MAX_CONFIRMATION_REQUIRED') {
        showError('MAX запросил дополнительное подтверждение входа. Проверьте приложение MAX и создайте новый QR-код.');
      } else if (error?.code === 'MAX_AUTHORIZATION_CHANGED') showError('Доступ к настройкам изменился. Войдите в сервис и начните подключение заново.');
      else if (operation.account || operation.expected) {
        if (canSync()) scheduleReconnect();
        else pauseSync();
      }
      else showError(unavailable);
    }

    function launch(details, saved, initialState) {
      const operation = { ...details, controller: new AbortController(), staged: [], stagedCharacters: 0 };
      const deadline = Date.now() + maximumAttemptMs;
      active = operation;
      state = initialState;
      const expire = (expiresAt) => {
        clearTimeout(operation.timeout);
        operation.timeout = setTimeout(() => {
          failed(operation, operation.attemptId ? { code: 'MAX_QR_EXPIRED' } : undefined);
        }, Math.max(0, expiresAt - Date.now()));
        operation.timeout.unref();
      };
      async function authorizePairing() {
        try {
          await operation.assertActorCurrent?.();
        } catch {
          throw new RequestError(403, 'Доступ к настройкам изменился.', 'MAX_AUTHORIZATION_CHANGED');
        }
      }
      expire(deadline);
      void Promise.resolve().then(async () => {
        if (operation.assertActorCurrent) await authorizePairing();
        if (active !== operation || !checkOwnership()) return null;
        if (!operation.attemptId && !canSync()) {
          pauseSync();
          return null;
        }
        return connectMax({
          saved,
          clientSessionId,
          signal: operation.controller.signal,
          maySync: () => active === operation && checkOwnership() && canSync(),
          onQr(value) {
            if (active !== operation || !operation.attemptId || operation.account || !checkOwnership()) return;
            const qr = qrValue(value, deadline);
            if (!qr) return;
            operation.qr = qr;
            state = { status: 'pending', expiresAt: qr.expiresAt };
            expire(qr.expiresAt);
          },
          onConversation(value, incomingEventId) {
            if (active !== operation || !checkOwnership() || !canSync()) return;
            const conversation = normalizeMaxConversation(value);
            if (!conversation) return;
            if (operation.account) {
              try {
                transact(() => messenger.ingestMaxConversation(operation.account.id, conversation, { incomingEventId }));
              } catch (error) {
                failed(operation, error);
              }
            } else {
              const characters = conversation.messages.reduce((total, message) => total + message.text.length + 240, 400);
              if (operation.staged.length < 100 && operation.stagedCharacters + characters <= maxStagedCharacters) {
                operation.staged.push({ conversation, incomingEventId });
                operation.stagedCharacters += characters;
              }
            }
          },
          onSession(value) {
            if (active !== operation || !checkOwnership()) return;
            try {
              const session = sessionValue(value);
              if (operation.account) {
              saveAccount(operation.account, session);
              } else operation.session = session;
            } catch (error) {
              failed(operation, error);
            }
          },
        });
      }).then(async (result) => {
        if (result?.closed && typeof result.closed.then === 'function') {
          void Promise.resolve(result.closed).then((closeCause) => failed(operation, { closeCause }),
            (error) => failed(operation, error));
        }
        if (active !== operation || !checkOwnership()) return;
        if (!result?.closed || typeof result.closed.then !== 'function') throw new Error('Invalid MAX transport connection');
        const account = accountValue(result.account);
        if (operation.expected && operation.expected !== account.id) {
          throw new RequestError(409, invalidSession, 'MAX_SESSION_EXPIRED');
        }
        if (operation.target && operation.target !== account.id) throw new RequestError(409, 'Неверный аккаунт MAX.', 'MAX_WRONG_ACCOUNT');
        if (operation.assertActorCurrent) await authorizePairing();
        if (active !== operation || !checkOwnership()) return;
        if (operation.attemptId && !operation.target && storedAccount(account.id)) {
          throw new RequestError(409, 'Аккаунт MAX уже подключён.', 'MAX_ACCOUNT_ALREADY_CONNECTED');
        }
        const session = operation.session ?? sessionValue(result.session);
        const undoClaim = operation.expected ? undefined : claimAccount(account.id, { primary: isPrimary(account.id) });
        try {
          transact(() => {
            saveAccount(account, session);
            messenger.connectMaxAccount(account);
            if (canSync()) {
              for (const { conversation, incomingEventId } of operation.staged) {
                messenger.ingestMaxConversation(account.id, conversation, { incomingEventId });
              }
            }
          });
        } catch (error) {
          undoClaim?.();
          throw error;
        }
        clearTimeout(operation.timeout);
        accountId = account.id;
        operation.account = account;
        operation.sendMessage = result.sendMessage;
        if (operation.attemptId) onPaired(account.id);
        if (typeof operation.sendMessage === 'function') messenger.setMaxSendAvailable(account.id);
        operation.qr = undefined;
        operation.session = undefined;
        operation.staged.length = 0;
        operation.assertActorCurrent = undefined;
        reconnectCount = 0;
        state = { status: 'connected', accountName: account.name };
        if (!canSync()) pauseSync();
        else if (result.syncing === false) {
          stopActive();
          resume();
        }
      }).catch((error) => failed(operation, error));
    }

    function refreshOwnership() {
      if (!checkOwnership() || typeof connectMax !== 'function') return false;
      if (!canSync()) pauseSync();
      else if (!restored) {
        restored = true;
        if (active?.account && typeof active.sendMessage === 'function') messenger.setMaxSendAvailable(active.account.id);
        else resume();
      }
      return true;
    }

    async function send(id, conversationId, outgoing, assertActorCurrent, requireNewOperation) {
      const { requestId, text, attachment, fingerprint } = outgoing;
      const operation = active;
      if (typeof operation?.sendMessage !== 'function') throw sendError('MAX_SEND_UNAVAILABLE');

      let clientId;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const candidate = randomInt(1, 0x80000000);
        if (reserveRequest.run(requestId, id, fingerprint, candidate).changes) {
          clientId = candidate;
          break;
        }
        const existing = sentRequest.get(requestId);
        if (existing) return repeatSend(id, outgoing, existing);
      }
      if (clientId === undefined) throw sendError('MAX_SEND_UNAVAILABLE');
      sendsInProgress.add(requestId);
      inFlight.add(requestId);

      async function authorize() {
        try {
          await assertActorCurrent();
        } catch {
          throw sendError('MAX_SEND_ACCESS_CHANGED');
        }
        requireNewOperation();
        if (!canSync()) throw sendError('MAX_SEND_UNAVAILABLE');
        if (!checkOwnership()) throw sendError('MAX_WORKER_UNAVAILABLE');
        if (operation !== active) throw sendError('MAX_SEND_UNAVAILABLE');
        if (messenger.maxSendTarget(accountId, id) !== conversationId) throw sendError('MAX_CONVERSATION_UNKNOWN');
      }

      let confirmedMessage;
      try {
        const result = await operation.sendMessage({ conversationId, text, attachment, clientId, authorize });
        if (!checkOwnership() || result?.direction !== 'outgoing') throw sendError('MAX_SEND_UNCERTAIN');
        const message = normalizeMaxMessage({
          ...result,
          attachment: result.attachment ?? (attachment
            && { name: attachment.name, size: attachment.bytes.length, type: attachment.type }),
        });
        if (!message) throw sendError('MAX_SEND_UNCERTAIN');
        transact(() => {
          messenger.recordMaxSentMessage(id, message);
          acknowledgeRequest.run(message.id, requestId);
        });
        confirmedMessage = messenger.maxMessage(id, message.id);
      } catch (error) {
        const code = error?.code === 'MAX_TRANSPORT_UNAVAILABLE' ? 'MAX_SEND_UNAVAILABLE' : error?.code;
        if (typeof code === 'string' && code.startsWith('BRANCH_PLUGIN_')) {
          if (checkOwnership()) rejectRequest.run('MAX_SEND_UNAVAILABLE', requestId);
          throw error;
        }
        const outcome = maxSendErrors.has(code) ? code : 'MAX_SEND_UNCERTAIN';
        if (outcome !== 'MAX_SEND_UNCERTAIN' && checkOwnership()) rejectRequest.run(outcome, requestId);
        throw sendError(outcome);
      } finally {
        sendsInProgress.delete(requestId);
        inFlight.delete(requestId);
        if (!canSync()) pauseSync();
      }
      await assertActorCurrent();
      return { message: confirmedMessage };
    }

    return {
      view,
      send,
      start(actor, assertActorCurrent, target) {
        if (active?.qr && active.qr.expiresAt <= Date.now()) failed(active, { code: 'MAX_QR_EXPIRED' });
        if (active || timer) return view(actor);
        launch({ actor, attemptId: randomUUID(), assertActorCurrent, previousState: state, target }, undefined, { status: 'starting' });
        return view(actor);
      },
      cancel(actor, attemptId) {
        if (!active?.attemptId || active.account) return view(actor);
        if (active.actor !== actor || active.attemptId !== attemptId) {
          throw new RequestError(404, 'Запрос на подключение MAX не найден.');
        }
        const { previousState } = active;
        stopActive();
        state = previousState;
        return view(actor);
      },
      refreshOwnership,
      suspend,
      close() {
        closed = true;
        clearReconnect();
        stopActive();
      },
    };
  }

  function synchronizeAccounts() {
    const accounts = allAccounts();
    const currentIds = new Set(accounts.map(({ accountId }) => accountId));
    for (const [id, session] of sessions) {
      if (!currentIds.has(id)) {
        session.close();
        sessions.delete(id);
      }
    }
    for (const { accountId } of accounts) {
      if (!sessions.has(accountId)) sessions.set(accountId, createSession(accountId));
    }
    return accounts;
  }

  function suspend() {
    reconciled = false;
    pairing?.session.suspend();
    for (const session of sessions.values()) session.suspend();
  }

  function refreshOwnership() {
    if (!workerOwnsAccounts()) {
      suspend();
      return false;
    }
    if (typeof connectMax !== 'function') return false;
    const accounts = synchronizeAccounts();
    const released = finishReleases();
    if (released && !reconciled) {
      try {
        // A worker might have stopped between reserving an account and saving its credentials.
        reconcileAccounts(accounts.map(({ accountId }) => accountId));
        reconciled = true;
      } catch { return false; }
    }
    for (const session of sessions.values()) session.refreshOwnership();
    return released;
  }

  function view(actor) {
    const accounts = allAccounts().map(({ accountId, accountName }) => {
      const id = maxAccountConnectionId(accountId);
      const current = sessions.get(accountId)?.view(actor);
      return { id, accountName, ...(current?.status === 'idle' || !current ? { status: 'reconnecting' } : current) };
    });
    const current = pairing?.session.view(actor);
    return { accounts, pairing: current ? { ...current, ...(pairing.targetId && { targetAccountId: pairing.targetId }) } : latestPairing };
  }

  function resolveAccount(id) {
    if (typeof id !== 'string' || !/^max:[0-9a-f]{64}$/.test(id)) return undefined;
    return allAccounts().find(({ accountId }) => maxAccountConnectionId(accountId) === id);
  }

  function unknownAccount() {
    return new RequestError(404, 'Аккаунт MAX в этом филиале не найден.', 'MAX_ACCOUNT_NOT_FOUND');
  }

  return {
    view,
    start(actor, assertActorCurrent, targetId) {
      actorId(actor);
      if (!refreshOwnership()) throw sendError('MAX_WORKER_UNAVAILABLE');
      const target = targetId === undefined ? undefined : resolveAccount(targetId);
      if (targetId !== undefined && !target) throw unknownAccount();
      const status = pairing?.session.view(actor).status;
      if (status === 'starting' || status === 'pending') {
        if (pairing.targetId === targetId) pairing.session.start(actor, assertActorCurrent, target?.accountId);
        return view(actor);
      }
      pairing?.session.close();
      latestPairing = { status: 'idle' };
      const session = createSession(undefined, (accountId) => {
        sessions.get(accountId)?.close();
        sessions.set(accountId, session);
        pairing = undefined;
        latestPairing = { status: 'connected', accountId: maxAccountConnectionId(accountId), ...(targetId && { targetAccountId: targetId }) };
      });
      pairing = { session, targetId };
      session.start(actor, assertActorCurrent, target?.accountId);
      return view(actor);
    },
    cancel(actor, attemptId) {
      actorId(actor);
      if (!workerOwnsAccounts()) throw sendError('MAX_WORKER_UNAVAILABLE');
      if (pairing?.session.cancel(actor, attemptId).status === 'idle') pairing = undefined;
      return view(actor);
    },
    disconnect(actor, id) {
      actorId(actor);
      if (!workerOwnsAccounts()) throw sendError('MAX_WORKER_UNAVAILABLE');
      const accounts = id === undefined ? allAccounts() : [];
      if (id === undefined && accounts.length > 1) {
        throw new RequestError(409, 'Выберите аккаунт MAX для отключения.', 'MAX_ACCOUNT_REQUIRED');
      }
      const row = id === undefined ? accounts[0] : resolveAccount(id);
      if (!row) {
        if (id !== undefined) throw unknownAccount();
        if (!finishReleases()) throw new RequestError(503, pendingRelease, 'MAX_ACCOUNT_RELEASE_PENDING');
        return view(actor);
      }
      const { accountId } = row;
      const status = pairing?.session.view(actor).status;
      if (status === 'starting' || status === 'pending') {
        throw new RequestError(409, 'Сначала завершите подключение аккаунта MAX.', 'MAX_PAIRING_IN_PROGRESS');
      }
      transact(() => {
        removePrimary.run(accountId);
        removeExtra.run(accountId);
        messenger.disconnectMaxAccount(accountId);
        queueRelease.run(accountId);
      });
      sessions.get(accountId)?.close();
      sessions.delete(accountId);
      if (latestPairing.accountId === maxAccountConnectionId(accountId)) latestPairing = { status: 'idle' };
      if (!finishReleases()) throw new RequestError(503, pendingRelease, 'MAX_ACCOUNT_RELEASE_PENDING');
      return view(actor);
    },
    async send(id, input, assertActorCurrent, requireNewOperation = () => {}) {
      if (typeof assertActorCurrent !== 'function') throw sendError('MAX_SEND_ACCESS_CHANGED');
      await assertActorCurrent();
      if (!workerOwnsAccounts()) throw sendError('MAX_WORKER_UNAVAILABLE');
      const outgoing = outgoingMessage(input);
      const previous = sentRequest.get(outgoing.requestId);
      if (previous) return repeatSend(id, outgoing, previous);
      requireNewOperation();
      if (!canSync()) throw sendError('MAX_SEND_UNAVAILABLE');
      refreshOwnership();
      if (!sessions.size) throw sendError('MAX_SEND_UNAVAILABLE');
      if (typeof id !== 'string' || !/^max:[0-9a-f]{64}$/.test(id)) {
        throw new RequestError(404, 'Переписка MAX не найдена.');
      }
      for (const [accountId, session] of sessions) {
        const conversationId = messenger.maxSendTarget(accountId, id);
        if (conversationId) return session.send(id, conversationId, outgoing, assertActorCurrent, requireNewOperation);
      }
      throw new RequestError(404, 'Переписка MAX недоступна для отправки.');
    },
    restore: refreshOwnership,
    refreshOwnership,
    suspend,
    close() {
      stopped = true;
      pairing?.session.close();
      for (const session of sessions.values()) session.close();
      sessions.clear();
    },
  };
}
