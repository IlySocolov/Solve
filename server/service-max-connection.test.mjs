import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { test } from 'node:test';
import { createMaxBranchRegistry } from './max-branch-registry.mjs';
import { RequestError } from './orders.mjs';
import { createServiceMaxConnection as createServiceMaxAccounts } from './service-max-connection.mjs';
import { createServiceMessenger, maxAccountConnectionId, normalizeMaxConversation } from './service-messenger.mjs';

const owner = 'branch-test-admin-session';
const account = { id: 'fixture-max-account', name: 'Рабочий аккаунт' };
const session = { token: 'fixture-opaque-session-token', device: '30a70278-2985-413a-bdbc-d14696e40236' };
const initialQr = 'https://max.ru/example-fixture';

function createServiceMaxConnection(...options) {
  const runtime = createServiceMaxAccounts(...options);
  function singleAccountView({ accounts, pairing }) {
    if (!['idle', 'connected'].includes(pairing.status)) return pairing;
    if (!accounts.length) return { status: 'idle' };
    const { id: _internal, ...single } = accounts[0];
    return single;
  }
  return {
    ...runtime,
    view: (actor) => singleAccountView(runtime.view(actor)),
    start: (...args) => singleAccountView(runtime.start(...args)),
    cancel: (...args) => singleAccountView(runtime.cancel(...args)),
    disconnect: (...args) => singleAccountView(runtime.disconnect(...args)),
  };
}

function fakeTransport() {
  const calls = [];
  function connectMax(options) {
    const closed = Promise.withResolvers();
    const result = Promise.withResolvers();
    options.signal.addEventListener('abort', closed.resolve, { once: true });
    calls.push({
      ...options,
      connect: (confirmedSession = session, sendMessage, confirmedAccount = account) => result.resolve({
        account: confirmedAccount, session: confirmedSession, closed: closed.promise, sendMessage,
      }),
      disconnect: closed.resolve,
      reject: result.reject,
    });
    return result.promise;
  }
  return { calls, connectMax };
}

function postMessage(id, time, direction = 'incoming') {
  return { id, text: id, direction, createdAt: `2026-03-26T10:${time}:00.000Z` };
}

async function until(assertion) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (assertion()) return;
    await setTimeout(5);
  }
  assert.ok(assertion(), 'Expected state transition');
}

test('MAX pairs multiple profiles, routes replies to their own account and disconnects profiles independently', async (t) => {
  const platformDb = new DatabaseSync(':memory:');
  const db = new DatabaseSync(':memory:');
  const messenger = createServiceMessenger(db);
  const { calls, connectMax } = fakeTransport();
  const registry = createMaxBranchRegistry(platformDb);
  const max = createServiceMaxAccounts(db, ':memory:', {
    messenger, connectMax, ...registry.forBranch('same-company', 'first-branch'),
  });
  t.after(() => { max.close(); db.close(); platformDb.close(); });

  const other = { id: 'fixture-other-account', name: 'Профиль другого подразделения' };
  const firstId = maxAccountConnectionId(account.id);
  const secondId = maxAccountConnectionId(other.id);
  const senders = [];
  async function connectProfile(profile, publicId, text, count) {
    max.start(owner);
    await until(() => calls.length === count);
    const operation = calls.at(-1);
    operation.onConversation({ id: 'same-provider-chat', name: text, canSend: true, messages: [postMessage(text, '01')] });
    operation.connect(session, async ({ conversationId, authorize }) => {
      assert.equal(conversationId, 'same-provider-chat');
      await authorize();
      senders.push(profile.name);
      return postMessage(`sent-${count}`, '02', 'outgoing');
    }, profile);
    await until(() => max.view(owner).pairing.accountId === publicId);
    assert.equal(max.view(owner).accounts.find(({ id }) => id === publicId).status, 'connected');
  }

  await connectProfile(account, firstId, 'Первый клиент', 1);
  await connectProfile(other, secondId, 'Второй клиент', 2);
  assert.deepEqual(new Set(max.view(owner).accounts.map(({ id }) => id)), new Set([firstId, secondId]));
  assert.equal(JSON.stringify(max.view(owner)).includes(other.id), false);
  assert.equal(db.prepare('SELECT count(*) AS total FROM service_max_connection').get().total, 1);
  assert.equal(db.prepare('SELECT count(*) AS total FROM service_max_connections').get().total, 1);
  assert.equal(messenger.inbox().connections.length, 2);
  assert.throws(() => max.disconnect(owner), { status: 409, code: 'MAX_ACCOUNT_REQUIRED' });

  const previous = messenger.inbox().conversations;
  for (const chat of previous) {
    assert.equal(chat.canSend, true);
    await max.send(chat.id, { requestId: randomUUID(), text: 'Текст из филиала' }, () => {});
    assert.equal(senders.at(-1), chat.name === 'Первый клиент' ? account.name : other.name);
  }
  assert.deepEqual(new Set(senders), new Set([account.name, other.name]));

  max.start(owner);
  await until(() => calls.length === 3);
  calls[2].connect();
  await until(() => max.view(owner).pairing.code === 'MAX_ACCOUNT_ALREADY_CONNECTED');
  assert.equal(max.view(owner).accounts.length, 2);

  max.start(owner, () => {}, firstId);
  await until(() => calls.length === 4);
  calls[3].connect(session, undefined, other);
  await until(() => max.view(owner).pairing.code === 'MAX_WRONG_ACCOUNT');
  assert.equal(calls[0].signal.aborted, false);
  assert.equal(calls[1].signal.aborted, false);
  assert.equal(max.view(owner).accounts.length, 2);

  max.start(owner, () => {}, firstId);
  await until(() => calls.length === 5);
  calls[4].connect(session, undefined, account);
  await until(() => max.view(owner).pairing.accountId === firstId);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].signal.aborted, false);

  max.disconnect(owner, firstId);
  assert.equal(calls[4].signal.aborted, true);
  assert.equal(calls[1].signal.aborted, false);
  assert.deepEqual(max.view(owner).accounts.map(({ id }) => id), [secondId]);
  assert.equal(messenger.inbox().conversations[0].name, 'Второй клиент');
  assert.equal(messenger.inbox().conversations[0].canSend, true);
  const elsewhere = registry.forBranch('same-company', 'other-branch');
  assert.doesNotThrow(() => elsewhere.claimAccount(account.id));
  assert.throws(() => elsewhere.claimAccount(other.id), { code: 'MAX_ACCOUNT_ALREADY_BOUND' });
});

test('MAX restores both persisted sessions after a worker restarts', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'solve-max-profiles-'));
  const path = join(folder, 'workspace.sqlite');
  const db = new DatabaseSync(path);
  const transport = fakeTransport();
  const first = createServiceMaxAccounts(db, path, { connectMax: transport.connectMax });
  let restored;
  t.after(() => {
    first.close();
    restored?.close();
    db.close();
    unlinkSync(join(folder, `.${basename(path)}.solve-max.key`));
    unlinkSync(path);
    rmdirSync(folder);
  });
  const otherAccount = { id: 'fixture-other-account', name: 'Профиль другого подразделения' };
  const otherSession = { ...session, token: 'fixture-second-profile-secret' };
  first.start(owner);
  await until(() => transport.calls.length === 1);
  transport.calls[0].connect();
  await until(() => first.view(owner).pairing.status === 'connected');
  first.start(owner);
  await until(() => transport.calls.length === 2);
  transport.calls[1].connect(otherSession, undefined, otherAccount);
  await until(() => first.view(owner).accounts.length === 2);
  first.close();

  restored = createServiceMaxAccounts(db, path, { connectMax: transport.connectMax });
  assert.equal(restored.restore(), true);
  await until(() => transport.calls.length === 4);
  assert.deepEqual(transport.calls.slice(2).map(({ saved }) => saved), [session, otherSession]);
  transport.calls[2].connect();
  transport.calls[3].connect(otherSession, undefined, otherAccount);
  await until(() => restored.view(owner).accounts.every(({ status }) => status === 'connected'));
  assert.deepEqual(restored.view(owner).accounts.map(({ accountName }) => accountName), [account.name, otherAccount.name]);
  assert.equal(JSON.stringify(restored.view(owner)).includes(otherSession.token), false);
});

test('MAX keeps preauthorization data secret and ingests chronological deduplicated branch messages', async (t) => {
  const db = new DatabaseSync(':memory:');
  const transport = fakeTransport();
  const messenger = createServiceMessenger(db);
  const max = createServiceMaxConnection(db, ':memory:', { messenger, connectMax: transport.connectMax });
  t.after(() => { max.close(); db.close(); });
  const started = max.start(owner);
  assert.equal(started.status, 'starting');
  assert.equal(max.start(owner).attemptId, started.attemptId);
  await setImmediate();
  assert.equal(transport.calls.length, 1);
  const link = transport.calls[0];
  link.onQr({ url: 'https://max.ru.other.example/token', expiresAt: Date.now() + 10_000 });
  assert.equal(max.view(owner).qrUrl, undefined);
  link.onQr({ url: initialQr, expiresAt: Date.now() + 10_000 });
  assert.equal(max.view(owner).qrUrl, initialQr);
  assert.equal(max.view('another-owner').qrUrl, undefined);
  assert.equal(max.view('another-owner').attemptId, undefined);
  assert.throws(() => max.cancel('another-owner', started.attemptId), { status: 404 });
  link.onConversation({ id: 'one', name: 'Клиент',
    messages: [postMessage('already-read', '01')], readThrough: 'already-read' });
  link.onConversation({ id: 'one', messages: [postMessage('received', '07')] }, 'received');
  assert.equal(messenger.inbox().connections.length, 0);
  assert.equal(messenger.inbox({ userId: 'owner' }).notificationUnread, 0);
  assert.equal(db.prepare('SELECT count(*) AS total FROM service_max_connection').get().total, 0);
  link.connect();
  await until(() => max.view(owner).status === 'connected');
  assert.deepEqual(max.view(owner), { status: 'connected', accountName: account.name });
  const conversation = messenger.inbox().conversations[0];
  assert.equal(conversation.unread, 1);
  assert.equal(messenger.inbox({ userId: 'owner' }).notificationUnread, 1);
  link.onConversation({ id: 'one', messages: [postMessage('late', '03'), postMessage('received', '07')] });
  const visible = messenger.messages(conversation.id);
  assert.deepEqual(visible.messages.map((message) => message.id), ['already-read', 'late', 'received']);
  assert.equal(visible.readThrough, 'late');
  assert.equal(messenger.inbox().conversations[0].name, 'Клиент');
  assert.equal(messenger.inbox().conversations[0].preview, 'received');
  assert.equal(messenger.markRead(conversation.id, visible.readThrough).unread, 0);
  link.onConversation({ id: 'one', messages: [postMessage('late-again', '04')] });
  assert.equal(messenger.inbox().unread, 1);
  db.exec("INSERT INTO service_messenger_connections (id,provider,name) VALUES ('other','avito','Авито')");
  assert.deepEqual(max.disconnect(owner), { status: 'idle' });
  assert.equal(link.signal.aborted, true);
  link.onConversation({ id: 'two', messages: [postMessage('stale', '05')] });
  const inbox = messenger.inbox();
  assert.deepEqual({ ...inbox, connections: inbox.connections.map((connection) => ({ ...connection })) }, {
    connections: [{ id: 'other', provider: 'avito', name: 'Авито' }], conversations: [], unread: 0,
  });
  assert.equal(db.prepare('SELECT count(*) AS total FROM service_max_connection').get().total, 0);
});

test('cancelled, expired, and revoked local authorization attempts cannot retain messages or sessions', async (t) => {
  const db = new DatabaseSync(':memory:');
  const transport = fakeTransport();
  const messenger = createServiceMessenger(db);
  const max = createServiceMaxConnection(db, ':memory:', { messenger, connectMax: transport.connectMax });
  t.after(() => { max.close(); db.close(); });
  const { attemptId } = max.start(owner);
  await setImmediate();
  transport.calls[0].onConversation({ id: 'cancelled', messages: [postMessage('discarded', '05')] });
  assert.deepEqual(max.cancel(owner, attemptId), { status: 'idle' });
  assert.equal(transport.calls[0].signal.aborted, true);
  transport.calls[0].connect();
  max.start(owner);
  await setImmediate();
  transport.calls[1].onQr({ url: initialQr, expiresAt: Date.now() + 35 });
  await until(() => max.view(owner).status === 'error');
  assert.match(max.view(owner).error, /Время входа в MAX истекло/u);
  assert.equal(transport.calls[1].signal.aborted, true);
  let canPair = true;
  max.start(owner, async () => {
    if (!canPair) throw new Error('test private authorization details');
  });
  await setImmediate();
  canPair = false;
  transport.calls[2].onConversation({ id: 'revoked', messages: [postMessage('discarded-again', '05')] });
  transport.calls[2].connect();
  await until(() => max.view(owner).status === 'error');
  assert.match(max.view(owner).error, /Доступ к настройкам изменился/u);
  assert.equal(messenger.inbox().connections.length, 0);
  assert.equal(db.prepare('SELECT count(*) AS total FROM service_max_connection').get().total, 0);
});

test('an encrypted MAX session rotates, restores, reconnects and stops on provider revocation', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'solve-max-fixture-'));
  const database = join(folder, 'workspace.sqlite');
  const db = new DatabaseSync(database);
  const transport = fakeTransport();
  const messenger = createServiceMessenger(db);
  const failures = [];
  const options = { messenger, connectMax: transport.connectMax, reconnectDelays: [5],
    onConnectionFailure: (failure) => failures.push(failure) };
  const initial = createServiceMaxConnection(db, database, options);
  let restored;
  t.after(() => {
    initial.close();
    restored?.close();
    db.close();
    unlinkSync(join(folder, `.${basename(database)}.solve-max.key`));
    unlinkSync(database);
    rmdirSync(folder);
  });
  initial.start(owner);
  await setImmediate();
  const rotated = { ...session, token: 'fixture-rotated-token' };
  transport.calls[0].onSession(rotated);
  transport.calls[0].onConversation({ id: 'writable-chat', name: 'Проверка', canSend: true,
    messages: [postMessage('example', '01')] });
  transport.calls[0].connect();
  await until(() => initial.view(owner).status === 'connected');
  const { encrypted } = db.prepare('SELECT encrypted_session AS encrypted FROM service_max_connection').get();
  assert.ok(Buffer.from(encrypted, 'base64').length > 32);
  for (const secret of [session.token, session.device, rotated.token]) {
    assert.equal(Buffer.from(encrypted, 'base64').includes(secret), false);
    assert.equal(JSON.stringify(initial.view(owner)).includes(secret), false);
  }
  initial.close();
  restored = createServiceMaxConnection(db, database, options);
  restored.restore();
  assert.equal(restored.view(owner).status, 'reconnecting');
  await until(() => transport.calls.length === 2);
  assert.deepEqual(transport.calls[1].saved, rotated);
  const { clientSessionId } = transport.calls[1];
  assert.equal(typeof clientSessionId, 'bigint');
  const twiceRotated = { ...session, token: 'fixture-second-rotation' };
  transport.calls[1].connect(rotated);
  await until(() => restored.view(owner).status === 'connected');
  transport.calls[1].onSession(twiceRotated);
  const startup = { elapsedMs: 480, events: [
    { event: 'open', ms: 108 },
    { event: 'request', ms: 163, opcode: 19, seq: 2 },
    { event: 'reply', ms: 245, opcode: 19, seq: 2 },
    { event: 'request', ms: 246, opcode: 75, seq: 3 },
    { event: 'provider_reconnect', ms: 475, opcode: 3 },
  ] };
  transport.calls[1].disconnect({ reason: 'socket_closed', closeCode: 1006, opcode: -1, detail: 'fixture secret error',
    startup: { ...startup, events: [...startup.events.map(event => ({ ...event, token: rotated.token })),
      { event: 'reply', ms: 250, opcode: 64, seq: 4 }, { event: rotated.token, ms: 280 }, null] } });
  await until(() => transport.calls.length === 3);
  assert.deepEqual(transport.calls[2].saved, twiceRotated);
  assert.equal(transport.calls[2].clientSessionId, clientSessionId);
  transport.calls[2].disconnect({ reason: 'socket_closed', closeCode: 1006 });
  transport.calls[2].connect(twiceRotated);
  await until(() => transport.calls.length === 4);
  assert.equal(transport.calls[3].clientSessionId, clientSessionId);
  transport.calls[3].reject(Object.assign(new Error('fixture secret error'), { code: 'MAX_SESSION_EXPIRED' }));
  await until(() => restored.view(owner).status === 'error');
  assert.match(restored.view(owner).error, /Подключите аккаунт заново/u);
  assert.equal(messenger.inbox().conversations[0]?.sendAvailability, 'unavailable');
  assert.deepEqual(failures, [{ reason: 'socket_closed', closeCode: 1006, startup }, { reason: 'session_expired' }]);
  await setTimeout(25);
  assert.equal(transport.calls.length, 4);
});

test('a MAX session cannot be restored by copying its database and key to another branch path', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'solve-max-isolation-'));
  const firstPath = join(folder, 'first.sqlite');
  const secondPath = join(folder, 'second.sqlite');
  const firstKey = join(folder, '.first.sqlite.solve-max.key');
  const secondKey = join(folder, '.second.sqlite.solve-max.key');
  const transport = fakeTransport();
  const firstDb = new DatabaseSync(firstPath);
  const first = createServiceMaxConnection(firstDb, firstPath, { connectMax: transport.connectMax });
  let firstClosed = false;
  let second;
  let secondDb;
  t.after(() => {
    if (!firstClosed) {
      first.close();
      firstDb.close();
    }
    second?.close();
    secondDb?.close();
    for (const file of [firstPath, secondPath, firstKey, secondKey]) {
      try { unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    rmdirSync(folder);
  });
  first.start(owner);
  await setImmediate();
  transport.calls[0].connect();
  await until(() => first.view(owner).status === 'connected');
  first.close();
  firstDb.close();
  firstClosed = true;
  copyFileSync(firstPath, secondPath);
  copyFileSync(firstKey, secondKey);
  secondDb = new DatabaseSync(secondPath);
  second = createServiceMaxConnection(secondDb, secondPath, { connectMax: transport.connectMax });
  second.restore();
  assert.equal(second.view(owner).status, 'error');
  await setImmediate();
  assert.equal(transport.calls.length, 1);
});

test('MAX enriches restored chats and sends a scoped message at most once per operation', async (t) => {
  const db = new DatabaseSync(':memory:');
  const transport = fakeTransport();
  const messenger = createServiceMessenger(db);
  const max = createServiceMaxConnection(db, ':memory:', { messenger, connectMax: transport.connectMax });
  t.after(() => { max.close(); db.close(); });
  const sendCalls = [];
  const providerAcknowledgement = Promise.withResolvers();
  max.start(owner);
  await setImmediate();
  const link = transport.calls[0];
  const inboundFile = { name: 'Документ.pdf', size: 120, type: 'application/pdf' };
  link.onConversation({ id: 'existing-direct', name: 'Клиент', phone: '+7 (999) 001-29-00', canSend: true,
    messages: [{ ...postMessage('received-file', '01'), text: '', attachment: inboundFile }] });
  link.onConversation({ id: 'read-only-channel', name: 'Канал', canSend: false, messages: [postMessage('news', '01')] });
  link.connect(session, async ({ authorize, ...packet }) => {
    await authorize();
    sendCalls.push(packet);
    return providerAcknowledgement.promise;
  });
  await until(() => max.view(owner).status === 'connected');
  const { conversations } = messenger.inbox();
  const chat = conversations.find(({ name }) => name === 'Клиент');
  const channel = conversations.find(({ name }) => name === 'Канал');
  assert.equal(chat.canSend, true);
  assert.equal(chat.phone, '+79990012900');
  assert.equal(chat.preview, inboundFile.name);
  assert.deepEqual(messenger.messages(chat.id).messages[0].attachment, inboundFile);
  assert.equal(channel.canSend, undefined);
  assert.equal(JSON.stringify(conversations).includes('existing-direct'), false);

  const valid = () => {};
  const request = { requestId: randomUUID(), text: 'Посмотрите смету',
    attachment: { name: 'Смета.txt', type: 'text/plain', base64: Buffer.from('estimate').toString('base64') } };
  await assert.rejects(max.send(channel.id, request, valid), { status: 404 });
  await assert.rejects(max.send('existing-direct', request, valid), { status: 404 });
  await assert.rejects(max.send(chat.id, { ...request, attachment: { ...request.attachment, base64: 'abcd_!!!' } }, valid), { status: 400 });
  await assert.rejects(max.send(chat.id, { ...request, attachment: {
    ...request.attachment, base64: Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64'),
  } }, valid), { status: 413 });
  const pending = max.send(chat.id, request, valid);
  await until(() => sendCalls.length === 1);
  await assert.rejects(max.send(chat.id, request, valid), { code: 'MAX_SEND_PENDING' });
  await assert.rejects(max.send(chat.id, { ...request, text: 'Другое сообщение' }, valid), { code: 'MAX_SEND_REQUEST_CONFLICT' });
  const [submitted] = sendCalls;
  assert.equal(submitted.conversationId, 'existing-direct');
  assert.equal(submitted.text, request.text);
  assert.equal(submitted.attachment.bytes.toString(), 'estimate');
  assert.ok(Number.isInteger(submitted.clientId) && submitted.clientId > 0 && submitted.clientId <= 0x7fffffff);
  const providerResult = { ...postMessage('sent-file', '02', 'outgoing'), text: request.text };
  link.onConversation({ id: 'existing-direct', messages: [providerResult] });
  providerAcknowledgement.resolve(providerResult);
  const sent = await pending;
  assert.deepEqual(sent.message.attachment, { name: 'Смета.txt', size: 8, type: 'text/plain' });
  assert.deepEqual(await max.send(chat.id, request, valid), sent);
  assert.equal(sendCalls.length, 1);
  assert.equal(messenger.messages(chat.id).messages.filter(({ id }) => id === 'sent-file').length, 1);
  assert.equal(messenger.inbox().conversations.find(({ id }) => id === chat.id).phone, '+79990012900');
  link.onConversation({ id: 'existing-direct', phone: null, messages: [] });
  assert.equal(messenger.inbox().conversations.find(({ id }) => id === chat.id).phone, undefined);
  link.disconnect();
  await until(() => max.view(owner).status === 'reconnecting');
  assert.equal(messenger.inbox().conversations.find(({ id }) => id === chat.id).canSend, undefined);
  assert.deepEqual(await max.send(chat.id, request, valid), sent);
});

test('MAX never retries a request whose provider acknowledgement may have been lost', async (t) => {
  const db = new DatabaseSync(':memory:');
  const transport = fakeTransport();
  const messenger = createServiceMessenger(db);
  const options = { messenger, connectMax: transport.connectMax };
  const max = createServiceMaxConnection(db, ':memory:', options);
  t.after(() => { max.close(); db.close(); });
  let sendCalls = 0;
  max.start(owner);
  await setImmediate();
  const link = transport.calls[0];
  link.onConversation({ id: 'direct', canSend: true, messages: [] });
  link.connect(session, async ({ authorize }) => {
    await authorize();
    sendCalls += 1;
    throw Object.assign(new Error('private provider details'), { code: 'MAX_DELIVERY_UNCERTAIN' });
  });
  await until(() => max.view(owner).status === 'connected');
  const id = messenger.inbox().conversations[0].id;
  const request = { requestId: randomUUID(), text: 'Открываем запись?' };
  await assert.rejects(max.send(id, request, () => {}), { code: 'MAX_SEND_UNCERTAIN' });
  await assert.rejects(max.send(id, request, () => {}), { code: 'MAX_SEND_UNCERTAIN' });
  assert.equal(sendCalls, 1);
  assert.equal(db.prepare('SELECT count(*) AS total FROM service_messenger_max_sends WHERE message_id IS NULL').get().total, 1);
  let authorizeCount = 0;
  await assert.rejects(max.send(id, { ...request, requestId: randomUUID() }, () => {
    authorizeCount += 1;
    if (authorizeCount > 1) throw new Error('test grant revoked');
  }), { code: 'MAX_SEND_ACCESS_CHANGED' });
  assert.equal(sendCalls, 1);
  assert.equal(messenger.messages(id).messages.length, 0);
});

test('disabling Messenger stops MAX sync and new sends but settles an already dispatched message', async (t) => {
  const db = new DatabaseSync(':memory:');
  const transport = fakeTransport();
  const messenger = createServiceMessenger(db);
  let enabled = false;
  const max = createServiceMaxConnection(db, ':memory:', {
    messenger, connectMax: transport.connectMax, maySync: () => enabled,
  });
  t.after(() => { max.close(); db.close(); });
  const requireNewOperation = () => {
    if (!enabled) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED');
  };
  const providerAcknowledgement = Promise.withResolvers();
  const dispatched = Promise.withResolvers();
  const verifyActor = () => {};
  max.start(owner);
  await setImmediate();
  const pairing = transport.calls[0];
  assert.equal(pairing.maySync(), false);
  pairing.onConversation({ id: 'direct', canSend: true, messages: [postMessage('received-during-pairing', '01')] });
  pairing.connect();
  await until(() => max.view(owner).status === 'connected');
  assert.equal(pairing.signal.aborted, true);
  assert.equal(messenger.inbox().connections.length, 1);
  assert.equal(messenger.inbox().conversations.length, 0);

  enabled = true;
  max.restore();
  await until(() => transport.calls.length === 2);
  const live = transport.calls[1];
  live.onConversation({ id: 'direct', canSend: true, messages: [postMessage('before-disabled', '02')] });
  live.connect(session, async ({ authorize }) => {
    await authorize();
    dispatched.resolve();
    return providerAcknowledgement.promise;
  });
  await until(() => max.view(owner).status === 'connected');
  const id = messenger.inbox().conversations[0].id;
  const request = { requestId: randomUUID(), text: 'Смета' };
  const send = max.send(id, request, verifyActor, requireNewOperation);
  await dispatched.promise;
  enabled = false;
  max.refreshOwnership();
  assert.equal(live.signal.aborted, false);
  assert.equal(live.maySync(), false);
  live.onConversation({ id: 'direct', messages: [postMessage('blocked-incoming', '03')] });
  await assert.rejects(max.send(id, request, verifyActor, requireNewOperation), { code: 'MAX_SEND_PENDING' });
  await assert.rejects(max.send(id, { ...request, requestId: randomUUID() }, verifyActor, requireNewOperation),
    { code: 'BRANCH_PLUGIN_DISABLED' });
  assert.equal(messenger.inbox().conversations[0].canSend, undefined);
  enabled = true;
  max.refreshOwnership();
  assert.equal(messenger.inbox().conversations[0].canSend, true);
  enabled = false;
  max.refreshOwnership();

  providerAcknowledgement.resolve({ ...postMessage('confirmed-send', '04', 'outgoing'), text: request.text });
  const accepted = await send;
  assert.equal(live.signal.aborted, true);
  assert.equal(accepted.message.id, 'confirmed-send');
  assert.deepEqual(await max.send(id, request, verifyActor, requireNewOperation), accepted);
  assert.deepEqual(messenger.messages(id).messages.map(({ id: messageId }) => messageId), ['before-disabled', 'confirmed-send']);
});

test('new live incoming MAX messages notify both viewers and share the conversation read position', async (t) => {
  const db = new DatabaseSync(':memory:');
  const transport = fakeTransport();
  const messenger = createServiceMessenger(db);
  const max = createServiceMaxConnection(db, ':memory:', { messenger, connectMax: transport.connectMax });
  t.after(() => { max.close(); db.close(); });
  max.start(owner);
  await setImmediate();
  const link = transport.calls[0];
  link.connect();
  await until(() => max.view(owner).status === 'connected');

  const older = postMessage('history', '01');
  const incoming = postMessage('incoming', '02');
  const outgoing = postMessage('outgoing', '03', 'outgoing');
  link.onConversation({ id: 'chat', messages: [older] });
  const id = messenger.inbox().conversations[0].id;
  assert.equal(messenger.inbox({ userId: 'owner' }).notificationUnread, 0);

  link.onConversation({ id: 'chat', messages: [incoming] }, incoming.id);
  link.onConversation({ id: 'chat', messages: [outgoing] }, outgoing.id);
  assert.equal(messenger.inbox({ userId: 'owner' }).notificationUnread, 1);
  assert.equal(messenger.inbox({ userId: 'colleague' }).notificationUnread, 1);
  const firstCursor = messenger.inbox({ userId: 'owner' }).conversations[0].notificationCursor;
  assert.ok(Number.isSafeInteger(firstCursor));
  assert.equal(messenger.inbox({ userId: 'colleague' }).conversations[0].notificationCursor, firstCursor);
  messenger.markRead(id, outgoing.id, 'colleague');
  const ownerInbox = messenger.inbox({ userId: 'owner' });
  assert.equal(ownerInbox.unread, 0);
  assert.equal(ownerInbox.conversations[0].notificationUnread, 0);
  assert.equal(messenger.inbox({ userId: 'colleague' }).notificationUnread, 0);
  messenger.markRead(id, older.id, 'owner');
  assert.equal(messenger.inbox({ userId: 'owner' }).notificationUnread, 0);
  messenger.markRead(id, outgoing.id, 'owner');
  assert.equal(messenger.inbox({ userId: 'owner' }).notificationUnread, 0);
  assert.equal(messenger.inbox({ userId: 'owner' }).conversations[0].notificationCursor, null);

  link.onConversation({ id: 'chat', messages: [older] }, older.id);
  link.onConversation({ id: 'chat', messages: [incoming] }, incoming.id);
  assert.equal(messenger.inbox({ userId: 'owner' }).notificationUnread, 0);
  assert.equal(messenger.inbox({ userId: 'colleague' }).notificationUnread, 0);
  const next = postMessage('another', '04');
  link.onConversation({ id: 'chat', messages: [next] }, next.id);
  messenger.markRead(id, outgoing.id, 'owner');
  for (const userId of ['owner', 'colleague']) {
    const inbox = messenger.inbox({ userId });
    assert.equal(inbox.notificationUnread, 1);
    assert.ok(inbox.conversations[0].notificationCursor > firstCursor);
  }
});

test('MAX refreshes previously imported unread badges on reconnect and still reports new messages', async (t) => {
  const db = new DatabaseSync(':memory:');
  const transport = fakeTransport();
  const messenger = createServiceMessenger(db);
  const max = createServiceMaxConnection(db, ':memory:', { messenger, connectMax: transport.connectMax, reconnectDelays: [5] });
  t.after(() => { max.close(); db.close(); });

  const reply = postMessage('reply', '05', 'outgoing');
  const answered = { id: 'answered', name: 'Отвеченный диалог', messages: [
    postMessage('first', '01'), postMessage('second', '02'), postMessage('third', '03'), postMessage('fourth', '04'), reply,
  ] };
  const unread = { id: 'unread', name: 'Непрочитанный диалог', messages: [postMessage('pending', '04')] };
  function badges() {
    return Object.fromEntries(messenger.inbox({ userId: owner }).conversations
      .map((chat) => [chat.name, [chat.unread, chat.notificationUnread]]));
  }

  max.start(owner);
  await until(() => transport.calls.length === 1);
  const initial = transport.calls[0];
  initial.onConversation(answered);
  initial.onConversation(unread);
  initial.connect();
  await until(() => max.view(owner).status === 'connected');
  assert.deepEqual(badges(), { [answered.name]: [4, 0], [unread.name]: [1, 0] });

  initial.disconnect();
  await until(() => transport.calls.length === 2);
  const restored = transport.calls[1];
  restored.onConversation({ ...answered, readThrough: reply.id });
  restored.onConversation(unread);
  restored.connect();
  await until(() => max.view(owner).status === 'connected');
  assert.deepEqual(badges(), { [answered.name]: [0, 0], [unread.name]: [1, 0] });

  const next = postMessage('next', '06');
  restored.onConversation({ ...answered, messages: [next] }, next.id);
  assert.deepEqual(badges(), { [answered.name]: [1, 1], [unread.name]: [1, 0] });
  const conversation = messenger.inbox().conversations.find(({ name }) => name === answered.name);
  assert.deepEqual(messenger.messages(conversation.id).messages.map(({ id }) => id),
    [...answered.messages, next].map(({ id }) => id));
});

test('MAX only marks outgoing messages through the verified recipient cursor as read', async (t) => {
  const db = new DatabaseSync(':memory:');
  const transport = fakeTransport();
  const messenger = createServiceMessenger(db);
  const max = createServiceMaxConnection(db, ':memory:', { messenger, connectMax: transport.connectMax });
  t.after(() => { max.close(); db.close(); });
  max.start(owner);
  await until(() => transport.calls.length === 1);
  const link = transport.calls[0];
  link.connect();
  await until(() => max.view(owner).status === 'connected');

  const older = postMessage('sent-earlier', '02', 'outgoing');
  const newest = postMessage('sent-later', '03', 'outgoing');
  const reply = postMessage('received', '01');
  const chat = { id: 'direct', externalPeerId: '8' };
  link.onConversation({ ...chat, messages: [reply, older, newest], readThrough: newest.id });
  const preview = () => messenger.inbox().conversations[0];
  const statuses = () => messenger.messages(preview().id).messages.map(({ deliveryStatus }) => deliveryStatus);
  assert.deepEqual(statuses(), [undefined, 'sent', 'sent']);
  assert.equal(preview().lastMessageDeliveryStatus, 'sent');
  assert.equal(preview().deliveryUpdatedAt, undefined);

  link.onConversation({ ...chat, peerReadAt: Date.parse(older.createdAt) });
  assert.deepEqual(statuses(), [undefined, 'read', 'sent']);
  assert.equal(preview().lastMessageDeliveryStatus, 'sent');
  assert.equal(preview().deliveryUpdatedAt, older.createdAt);

  link.onConversation({ ...chat, peerReadAt: Date.parse(newest.createdAt) });
  assert.deepEqual(statuses(), [undefined, 'read', 'read']);
  assert.equal(preview().lastMessageDeliveryStatus, 'read');
  assert.equal(preview().deliveryUpdatedAt, newest.createdAt);
  link.onConversation({ ...chat, peerReadAt: Date.parse(older.createdAt) });
  assert.equal(preview().deliveryUpdatedAt, newest.createdAt);

  link.onConversation({ ...chat, externalPeerId: '9' });
  assert.deepEqual(statuses(), [undefined, 'sent', 'sent']);
  assert.equal(preview().deliveryUpdatedAt, undefined);
  link.onConversation({ ...chat, externalPeerId: null, peerReadAt: Date.parse(newest.createdAt) });
  assert.deepEqual(statuses(), [undefined, 'sent', 'sent']);
});

test('MAX restores provider routing on old branch snapshots without losing existing history', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE service_messenger_connections (id TEXT PRIMARY KEY, provider TEXT NOT NULL, name TEXT NOT NULL,
        active INTEGER DEFAULT 1);
      CREATE TABLE service_messenger_conversations (id TEXT PRIMARY KEY, connection_id TEXT NOT NULL,
        name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        read_through INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE service_messenger_messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL,
        id TEXT NOT NULL, text TEXT NOT NULL, direction TEXT NOT NULL, created_at TEXT NOT NULL,
        UNIQUE (conversation_id,id));
    `);
    const key = (...parts) => 'max:' + createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    const connectionId = key('account', account.id);
    const conversationId = key('conversation', account.id, 'historical');
    const timestamp = '2026-03-26T10:01:00.000Z';
    db.prepare(`INSERT INTO service_messenger_connections VALUES (?, 'max', 'Тест MAX', 1)`).run(connectionId);
    db.prepare(`INSERT INTO service_messenger_conversations VALUES (?, ?, 'Клиент теста', ?, 1)`)
      .run(conversationId, connectionId, timestamp);
    db.prepare(`INSERT INTO service_messenger_messages VALUES (1, ?, 'old', 'Старая запись', 'incoming', ?)`)
      .run(conversationId, timestamp);

    const messenger = createServiceMessenger(db);
    assert.equal(messenger.maxSendTarget(account.id, conversationId), null);
    messenger.ingestMaxConversation(account.id, normalizeMaxConversation({ id: 'historical', phone: '+79990012800',
      canSend: true, messages: [postMessage('new', '02')] }));
    messenger.setMaxSendAvailable(account.id);
    assert.equal(messenger.maxSendTarget(account.id, conversationId), 'historical');
    assert.deepEqual(messenger.messages(conversationId).messages.map(({ id }) => id), ['old', 'new']);
    assert.equal(messenger.inbox().conversations[0].name, 'Клиент теста');
    assert.equal(messenger.inbox().conversations[0].phone, '+79990012800');
    assert.equal(messenger.inbox().unread, 1);
  } finally {
    db.close();
  }
});

test('MAX refuses standby mutations, discards pending and late data, and restores after ownership returns', async (t) => {
  const db = new DatabaseSync(':memory:');
  const transport = fakeTransport();
  const messenger = createServiceMessenger(db);
  let leader = false;
  const max = createServiceMaxConnection(db, ':memory:', {
    messenger, connectMax: transport.connectMax, mayOperate: () => leader,
  });
  t.after(() => { max.close(); db.close(); });
  assert.equal(max.refreshOwnership(), false);
  assert.throws(() => max.start(owner), { status: 503, code: 'MAX_WORKER_UNAVAILABLE' });
  assert.deepEqual(max.view(owner), { status: 'idle' });
  await setImmediate();
  assert.equal(transport.calls.length, 0);

  leader = true;
  max.start(owner);
  await until(() => transport.calls.length === 1);
  const pairing = transport.calls[0];
  pairing.onQr({ url: initialQr, expiresAt: Date.now() + 10_000 });
  assert.equal(max.view(owner).qrUrl, initialQr);
  leader = false;
  pairing.onConversation({ id: 'late-private', messages: [postMessage('not-accepted', '01')] });
  pairing.connect();
  assert.equal(pairing.signal.aborted, true);
  assert.equal(max.view(owner).qrUrl, undefined);
  assert.equal(max.view(owner).status, 'error');
  await setImmediate();
  assert.equal(messenger.inbox().connections.length, 0);

  leader = true;
  const started = max.start(owner);
  assert.equal(started.status, 'starting');
  await until(() => transport.calls.length === 2);
  const link = transport.calls[1];
  let sends = 0;
  link.connect(session, () => { sends += 1; });
  await until(() => max.view(owner).status === 'connected');
  link.onConversation({ id: 'known', canSend: true, messages: [postMessage('visible', '02')] });
  const { id } = messenger.inbox().conversations[0];
  assert.equal(messenger.inbox().conversations[0].canSend, true);
  leader = false;
  assert.equal(max.refreshOwnership(), false);
  assert.equal(link.signal.aborted, true);
  assert.deepEqual(max.view(owner), { status: 'reconnecting', accountName: account.name });
  assert.throws(() => max.disconnect(owner), { status: 503, code: 'MAX_WORKER_UNAVAILABLE' });
  await assert.rejects(max.send(id, { requestId: randomUUID(), text: 'Не отправится' }, () => {}),
    { status: 503, code: 'MAX_WORKER_UNAVAILABLE' });
  assert.equal(sends, 0);
  assert.equal(messenger.inbox().conversations[0].canSend, undefined);
  assert.equal(db.prepare('SELECT count(*) AS total FROM service_max_connection').get().total, 1);
  leader = true;
  assert.equal(max.refreshOwnership(), true);
  await until(() => transport.calls.length === 3);
  assert.deepEqual(transport.calls[2].saved, session);
});

test('MAX rejects pairing an account bound to another branch and retries interrupted claim release safely', async (t) => {
  const platformDb = new DatabaseSync(':memory:');
  const registry = createMaxBranchRegistry(platformDb);
  const firstDb = new DatabaseSync(':memory:');
  const secondDb = new DatabaseSync(':memory:');
  const firstTransport = fakeTransport();
  const secondTransport = fakeTransport();
  const firstBranch = registry.forBranch('tenant-a', 'branch-a');
  const secondBranch = registry.forBranch('tenant-b', 'branch-b');
  let closureAvailable = false;
  const first = createServiceMaxConnection(firstDb, ':memory:', {
    ...firstBranch,
    connectMax: firstTransport.connectMax,
    releaseAccount(accountId) {
      if (accountId !== undefined && !closureAvailable) throw new Error('test platform database unavailable');
      firstBranch.releaseAccount(accountId);
    },
  });
  const secondMessages = createServiceMessenger(secondDb);
  const second = createServiceMaxConnection(secondDb, ':memory:', {
    ...secondBranch, messenger: secondMessages, connectMax: secondTransport.connectMax,
  });
  t.after(() => {
    first.close();
    second.close();
    firstDb.close();
    secondDb.close();
    platformDb.close();
  });
  first.start(owner);
  await until(() => firstTransport.calls.length === 1);
  firstTransport.calls[0].connect();
  await until(() => first.view(owner).status === 'connected');
  second.start(owner);
  await until(() => secondTransport.calls.length === 1);
  secondTransport.calls[0].onConversation({ id: 'private-first-branch', messages: [postMessage('not-ingested', '01')] });
  secondTransport.calls[0].connect();
  await until(() => second.view(owner).status === 'error');
  assert.equal(second.view(owner).code, 'MAX_ACCOUNT_ALREADY_BOUND');
  assert.equal(secondTransport.calls[0].signal.aborted, true);
  assert.equal(secondMessages.inbox().connections.length, 0);
  assert.equal(secondDb.prepare('SELECT count(*) AS total FROM service_max_connection').get().total, 0);

  assert.throws(() => first.disconnect(owner), { code: 'MAX_ACCOUNT_RELEASE_PENDING' });
  assert.equal(firstTransport.calls[0].signal.aborted, true);
  assert.equal(firstDb.prepare('SELECT count(*) AS total FROM service_max_connection').get().total, 0);
  assert.equal(firstDb.prepare('SELECT count(*) AS total FROM service_max_pending_releases').get().total, 1);
  assert.throws(() => secondBranch.claimAccount(account.id), { code: 'MAX_ACCOUNT_ALREADY_BOUND' });
  closureAvailable = true;
  assert.equal(first.refreshOwnership(), true);
  assert.equal(firstDb.prepare('SELECT count(*) AS total FROM service_max_pending_releases').get().total, 0);
  second.start(owner);
  await until(() => secondTransport.calls.length === 2);
  secondTransport.calls[1].connect();
  await until(() => second.view(owner).status === 'connected');
  assert.throws(() => firstBranch.claimAccount(account.id), { code: 'MAX_ACCOUNT_ALREADY_BOUND' });
});

test('MAX will not restore legacy credentials when ownership is already claimed elsewhere', async (t) => {
  const platformDb = new DatabaseSync(':memory:');
  const branchDb = new DatabaseSync(':memory:');
  const registry = createMaxBranchRegistry(platformDb);
  const currentBranch = registry.forBranch('tenant-a', 'branch-a');
  const otherBranch = registry.forBranch('tenant-b', 'branch-b');
  const transport = fakeTransport();
  const messenger = createServiceMessenger(branchDb);
  let productionClaim = false;
  const max = createServiceMaxConnection(branchDb, ':memory:', {
    messenger,
    connectMax: transport.connectMax,
    claimAccount: (accountId) => productionClaim ? currentBranch.claimAccount(accountId) : undefined,
    releaseAccount: (accountId) => { if (productionClaim) currentBranch.releaseAccount(accountId); },
  });
  t.after(() => { max.close(); branchDb.close(); platformDb.close(); });
  max.start(owner);
  await until(() => transport.calls.length === 1);
  transport.calls[0].onConversation({ id: 'legacy-dialog', messages: [postMessage('historic', '01')] });
  transport.calls[0].connect();
  await until(() => max.view(owner).status === 'connected');
  assert.equal(messenger.inbox().connections.length, 1);
  max.suspend();
  otherBranch.claimAccount(account.id);
  productionClaim = true;
  max.restore();
  assert.equal(max.view(owner).code, 'MAX_ACCOUNT_ALREADY_BOUND');
  assert.equal(messenger.inbox().connections.length, 0);
  await setImmediate();
  assert.equal(transport.calls.length, 1);
});
