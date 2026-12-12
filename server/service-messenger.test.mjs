import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { RequestError } from './orders.mjs';
import { createServiceMessenger, normalizeMaxConversation } from './service-messenger.mjs';

test('local inbox reads active branch channels and keeps later messages unread', async (t) => {
  const branches = { a: createWorkspace(':memory:', { branchEnterprise: 'service' }),
    b: createWorkspace(':memory:', { branchEnterprise: 'service' }),
    detailing: createWorkspace(':memory:', { branchEnterprise: 'detailing' }),
    wash: createWorkspace(':memory:', { branchEnterprise: 'wash' }) };
  const oldMode = process.env.CRM_MODE;
  process.env.CRM_MODE = 'local';
  const role = { editScope: 'receptionist', account: { id: 'receptionist' }, canEditClosedOrders: false };
  const owner = { editScope: 'owner-session', account: { id: 'owner' }, canEditClosedOrders: true };
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const [, scope, ...path] = url.pathname.split('/');
    url.pathname = '/' + path.join('/');
    void branches[scope].handle(request, response, url, {
      branchPlugins: url.searchParams.has('plugin') ? {
        requireNewOperation(key) { assert.equal(key, 'messenger'); },
      } : undefined,
      requireServiceSession() {
        if (request.headers['x-fixture-role'] === 'owner') return owner;
        if (request.headers['x-fixture-role'] !== 'receptionist') throw new RequestError(401, 'Войдите в CRM.');
        return role;
      },
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    if (oldMode === undefined) delete process.env.CRM_MODE;
    else process.env.CRM_MODE = oldMode;
    await new Promise((resolve) => server.close(resolve));
    for (const workspace of Object.values(branches)) workspace.close();
  });
  const request = async ({ scope = 'a', path = '', body, status = 200, user = 'receptionist' } = {}) => {
    const result = await fetch(`http://127.0.0.1:${server.address().port}/${scope}/api/messengers${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'X-Fixture-Role': user, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const data = await result.json();
    assert.equal(result.status, status, JSON.stringify(data));
    return data;
  };
  function writeMessage(scope, chatId, id, text, direction, createdAt) {
    branches[scope].db.prepare(`
      INSERT INTO service_messenger_messages (conversation_id,id,text,direction,created_at) VALUES (?,?,?,?,?)
    `).run(chatId, id, text, direction, createdAt);
  }
  const empty = { connections: [], unread: 0, conversations: [] };
  await request({ user: 'guest', status: 401 });
  assert.deepEqual(await request({ scope: 'wash', user: 'owner' }), empty);
  assert.deepEqual(await request({ scope: 'wash', path: '?enterprise=wash', user: 'owner' }), empty);
  await request({ scope: 'wash', path: '?enterprise=service', user: 'owner', status: 404 });
  await request({ path: '?enterprise=wash', status: 404 });
  await request({ path: '/max-connection', user: 'guest', status: 401 });
  await request({ path: '/max-connection', status: 403 });
  await request({ path: '/max-connection', body: {}, status: 403 });
  for (const scope of ['wash', 'a']) {
    assert.deepEqual(await request({ scope, path: '/max-connection', user: 'owner' }),
      { status: 'idle', accounts: [], pairing: { status: 'idle' } });
  }
  assert.deepEqual(await request(), empty);
  assert.deepEqual(await request({ scope: 'b' }), empty);
  const sendPath = '/conversations/unavailable/messages';
  const outgoing = { requestId: 'ead41ba5-2021-4447-8cb7-cf57c1691480', text: 'Проверка отправки' };
  await request({ path: sendPath, status: 405 });
  await request({ path: sendPath, body: outgoing, user: 'guest', status: 401 });
  const noWashAccount = await request({ scope: 'wash', path: sendPath, body: outgoing, user: 'owner', status: 409 });
  assert.equal(noWashAccount.code, 'MAX_SEND_UNAVAILABLE');
  const noAccount = await request({ path: sendPath, body: outgoing, status: 409 });
  assert.equal(noAccount.code, 'MAX_SEND_UNAVAILABLE');
  branches.a.db.exec(`
    INSERT INTO service_messenger_connections (id,provider,name,active)
      VALUES ('source-a','fixture-max','Входящие MAX',1),('source-disabled','fixture-avito','Старые чаты',0);
    INSERT INTO service_messenger_conversations (id,connection_id,name,created_at)
      VALUES ('first','source-a','Клиент A','2026-03-26T08:00:00.000Z'),
        ('old','source-disabled','Архив клиента','2026-03-26T08:00:00.000Z');
  `);
  branches.b.db.exec(`
    INSERT INTO service_messenger_connections (id,provider,name) VALUES ('source-b','fixture-avito','Входящие Авито');
    INSERT INTO service_messenger_conversations (id,connection_id,name) VALUES ('first','source-b','Клиент Б');
  `);
  const time = '2026-03-26T10:00:00.000Z';
  writeMessage('a', 'first', 'incoming-a', 'Хочу записаться', 'incoming', time);
  writeMessage('a', 'first', 'sent-a', 'Какая машина?', 'outgoing', '2026-03-26T10:01:00.000Z');
  writeMessage('a', 'old', 'hidden', 'Архивная переписка', 'incoming', time);
  writeMessage('b', 'first', 'incoming-b', 'Другой филиал', 'incoming', time);

  const inbox = await request();
  assert.deepEqual(inbox.connections, [{ id: 'source-a', provider: 'fixture-max', name: 'Входящие MAX' }]);
  assert.deepEqual(inbox.conversations, [{
    id: 'first', provider: 'fixture-max', name: 'Клиент A', preview: 'Какая машина?',
    updatedAt: '2026-03-26T10:01:00.000Z', lastMessageAt: '2026-03-26T10:01:00.000Z', unread: 1,
  }]);
  assert.equal(inbox.unread, 1);
  assert.equal((await request({ scope: 'b', path: '/conversations/first' })).messages[0].id, 'incoming-b');
  await request({ scope: 'wash', path: '/conversations/first', user: 'owner', status: 404 });
  assert.deepEqual((await request({ path: '/conversations/first' })).messages.map(({ id }) => id), ['incoming-a', 'sent-a']);
  await request({ path: '/conversations/old', status: 404 });
  await request({ path: '/conversations/%ZZ', status: 400 });
  await request({ path: '/conversations/first/read', body: { through: 'incoming-b' }, status: 404 });
  await request({ path: '/conversations/first/read', body: { through: ' ' }, status: 400 });

  // Provider timestamps may arrive out of sequence. A message ingested after the read must stay unread.
  writeMessage('a', 'first', 'later-arrival', 'BMW 5', 'incoming', '2026-03-26T09:59:00.000Z');
  const readPath = '/conversations/first/read';
  assert.deepEqual(await request({ path: readPath, body: { through: 'sent-a' } }), { unread: 1 });
  assert.deepEqual(await request({ path: readPath, body: { through: 'incoming-a' } }), { unread: 1 });
  assert.deepEqual(await request({ path: readPath, body: { through: 'later-arrival' } }), { unread: 0 });
  assert.equal((await request({ scope: 'b' })).unread, 1);

  writeMessage('a', 'first', 'personal', 'Запись на завтра', 'incoming', time);
  branches.a.db.exec(`
    INSERT INTO service_messenger_recipient_notices (recipient_id, message_seq)
    SELECT 'owner', seq FROM service_messenger_messages WHERE id = 'personal'
  `);
  assert.equal((await request({ path: '?plugin=1' })).notificationUnread, 0);
  assert.equal((await request({ path: '?plugin=1', user: 'owner' })).notificationUnread, 1);
  await request({ path: readPath + '?plugin=1', body: { through: 'personal' } });
  const personalInbox = await request({ path: '?plugin=1', user: 'owner' });
  assert.equal(personalInbox.unread, 0);
  assert.equal(personalInbox.conversations[0].notificationUnread, 1);
  await request({ path: readPath + '?plugin=1', body: { through: 'personal' }, user: 'owner' });
  assert.equal((await request({ path: '?plugin=1', user: 'owner' })).notificationUnread, 0);

  writeMessage('a', 'first', 'broadcast', 'Вопрос по записи', 'incoming', time);
  branches.a.db.exec(`INSERT INTO service_messenger_broadcast_notices (message_seq)
    SELECT seq FROM service_messenger_messages WHERE id = 'broadcast'`);
  const [forReception, forOwner] = await Promise.all([
    request({ path: '?plugin=1' }), request({ path: '?plugin=1', user: 'owner' }),
  ]);
  assert.equal(forReception.notificationUnread, 1);
  assert.equal(forOwner.notificationUnread, 1);
  assert.equal(forReception.conversations[0].notificationCursor, forOwner.conversations[0].notificationCursor);
  await request({ path: readPath + '?plugin=1', body: { through: 'broadcast' } });
  assert.equal((await request({ path: '?plugin=1' })).notificationUnread, 0);
  const sharedInbox = await request({ path: '?plugin=1', user: 'owner' });
  assert.equal(sharedInbox.notificationUnread, 0);
  assert.equal(sharedInbox.conversations[0].notificationCursor, null);
  const otherBranchInbox = await request({ scope: 'b', path: '?plugin=1', user: 'owner' });
  assert.equal(otherBranchInbox.notificationUnread, 0);
  assert.equal(otherBranchInbox.unread, 1);

  for (const scope of ['a', 'detailing', 'wash']) {
    const messenger = createServiceMessenger(branches[scope].db);
    const account = { id: '100', name: 'Профиль MAX' };
    const chat = { id: '200', name: 'Клиент MAX', externalPeerId: '300' };
    const message = { id: 'message-max', text: 'Статус записи', direction: 'outgoing', createdAt: time };
    messenger.connectMaxAccount(account);
    messenger.ingestMaxConversation(account.id, normalizeMaxConversation({ ...chat, messages: [message] }));
    const maxPreview = async () => (await request({ scope, user: 'owner' })).conversations.find(({ provider }) => provider === 'max');
    assert.equal((await maxPreview()).lastMessageDeliveryStatus, 'sent');
    messenger.ingestMaxConversation(account.id, normalizeMaxConversation({ ...chat, peerReadAt: Date.parse(time) }));
    assert.equal((await maxPreview()).lastMessageDeliveryStatus, 'read');
  }
  assert.ok(!(await request({ scope: 'b' })).conversations.some(({ provider }) => provider === 'max'));

  process.env.CRM_MODE = 'saas';
  await request({ status: 404 });
  await request({ path: '/max-connection', user: 'owner', status: 404 });
  await request({ path: sendPath, body: outgoing, status: 404 });
  await request({ path: '/conversations/first', status: 404 });
  await request({ path: readPath, body: { through: 'sent-a' }, status: 404 });
});

test('Messenger returns both external accounts and narrows a page to the requested account', async (t) => {
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'wash' });
  const connections = ['a', 'b'].map(id => ({ id: `avito:${id}`, provider: 'avito', name: id }));
  const calls = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    void workspace.handle(request, response, url, {
      tenant: true,
      requireServiceSession: () => ({ editScope: 'wash-session', canUseMessenger: true, account: { id: 'manager' } }),
      messengerChannels: [{
        provider: 'avito',
        async inbox({ connectionId, offset, authorize }) {
          authorize();
          calls.push({ connectionId, offset });
          const accounts = connectionId ? connections.filter(({ id }) => id === connectionId) : connections;
          if (!accounts.length) throw new RequestError(404, 'Аккаунт Messenger недоступен.');
          return { connections: accounts, unread: accounts.length,
            conversations: accounts.map(account => ({ id: `chat:${account.id}`, connectionId: account.id, provider: 'avito', unread: 1 })),
            accountOffsets: Object.fromEntries(accounts.map(account => [account.id, offset + 50])) };
        },
      }],
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    workspace.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api/messengers`;
  const inbox = await (await fetch(base)).json();
  assert.deepEqual(inbox.connections, connections);
  assert.deepEqual(inbox.accountOffsets, { 'avito:a': 50, 'avito:b': 50 });
  assert.equal(inbox.unread, 2);
  const page = await (await fetch(`${base}?channel=avito&connection=avito%3Ab&offset=50`)).json();
  assert.deepEqual(page.connections, [connections[1]]);
  assert.deepEqual(page.conversations.map(({ connectionId }) => connectionId), ['avito:b']);
  assert.deepEqual(page.accountOffsets, { 'avito:b': 100 });
  assert.deepEqual(calls, [{ connectionId: undefined, offset: 0 }, { connectionId: 'avito:b', offset: 50 }]);
  assert.equal((await fetch(`${base}?channel=avito&connection=avito%3Aother`)).status, 404);
});
