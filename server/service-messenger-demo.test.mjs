import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { RequestError } from './orders.mjs';
import { createDetailingDemoMessenger, isDetailingDemoConversation } from './service-messenger-demo.mjs';

const demoTime = Date.parse('2026-12-04T11:00:00+03:00');
const scope = 'detailing:owner:cookie-a';
const secondScope = 'detailing:owner:cookie-b';
const requestId = 'c5b10c96-7a95-416a-b64a-6c8b83052bf5';

test('demo channels populate a live inbox shape and unread does not change in another session', () => {
  const demo = createDetailingDemoMessenger({ clock: () => demoTime });
  const initial = demo.inbox(scope);
  assert.deepEqual(initial.connections.map(({ provider }) => provider), ['max', 'telegram', 'avito', 'whatsapp']);
  assert.ok(initial.connections.every(({ demo }) => demo));
  const thread = initial.conversations.find(({ provider }) => provider === 'max');
  const detail = demo.messages(scope, thread.id);
  assert.equal(detail.messages.at(-1).id, detail.readThrough);
  assert.equal(detail.messages.at(-1).text, thread.preview);
  assert.ok(isDetailingDemoConversation(thread.id));
  assert.ok(!isDetailingDemoConversation('max:ordinary-conversation-id'));
  assert.equal(demo.markRead(scope, thread.id, detail.readThrough).unread, initial.unread - thread.unread);
  assert.equal(demo.inbox(secondScope).unread, initial.unread);
  assert.throws(() => demo.messages(scope, 'max:ordinary-conversation-id'), { status: 404 });
  assert.throws(() => demo.inbox(''), { status: 401 });
});

test('a demo send stores a local message and attachment label without keeping file contents', () => {
  const demo = createDetailingDemoMessenger({ clock: () => demoTime });
  const thread = demo.inbox(scope).conversations[0];
  const attachment = { name: 'Пробный файл.txt', type: 'text/plain', base64: Buffer.from('Данные примера.').toString('base64') };
  const body = { requestId, text: 'Тестовое сообщение', attachment };
  const { message } = demo.send(scope, thread.id, body);
  assert.deepEqual(message.attachment, { name: attachment.name, type: attachment.type, size: Buffer.byteLength('Данные примера.') });
  assert.equal(demo.send(scope, thread.id, body).message.id, message.id);
  assert.equal(demo.inbox(scope).conversations[0].preview, 'Тестовое сообщение');
  assert.equal(demo.messages(scope, thread.id).messages.filter(({ id }) => id === message.id).length, 1);
  assert.ok(demo.messages(secondScope, thread.id).messages.every(({ id }) => id !== message.id));
  assert.throws(() => demo.send(scope, thread.id, { ...body, text: 'Другой текст' }), { status: 409 });
  assert.throws(() => demo.send(scope, thread.id, { ...body, attachment: { ...attachment, base64: 'xxxx===_' } }), { status: 400 });
});

test('demonstration messages expire with the idle demo session', () => {
  let time = demoTime;
  const demo = createDetailingDemoMessenger({ clock: () => time });
  const id = demo.inbox(scope).conversations[0].id;
  const message = demo.send(scope, id, { requestId, text: 'Только текущий сеанс' }).message;
  time += 31 * 60_000;
  assert.ok(demo.messages(scope, id).messages.every(({ id }) => id !== message.id));
});

test('workspace APIs expose demo threads only under the authenticated demo scope', async (t) => {
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'service' });
  t.after(() => workspace.close());

  async function route(suffix = '', { body, method = body ? 'POST' : 'GET', demoDetailing = true, canUseMessenger = true, branchPlugins,
    messengerChannels, editScope = scope } = {}) {
    const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    request.method = method;
    request.headers = { 'content-type': 'application/json' };
    let status;
    let result;
    const response = {
      writeHead(value) { status = value; },
      end(value) { result = JSON.parse(value); },
    };
    await workspace.handle(request, response, new URL('/api/messengers' + suffix, 'http://localhost'), {
      tenant: true,
      demoDetailing,
      branchPlugins,
      messengerChannels,
      requireServiceSession: () => ({ editScope, account: { id: editScope }, canUseMessenger, canManageMessengers: true }),
    });
    return { status, result };
  }

  assert.equal((await route('', { canUseMessenger: false })).status, 403);
  assert.deepEqual((await route('', { demoDetailing: false })).result.connections, []);
  const channelConnection = { id: 'fixture-channel', provider: 'avito', name: 'Профиль подключён' };
  const activeAvito = await route('', { messengerChannels: [{ provider: 'avito',
    inbox({ authorize }) {
      authorize();
      return { connection: channelConnection, conversations: [], nextOffset: null };
    },
  }] });
  assert.equal(activeAvito.status, 200);
  assert.deepEqual(activeAvito.result.connections, [channelConnection]);
  assert.deepEqual(activeAvito.result.conversations, []);
  assert.equal((await route('/max-connection')).result.status, 'idle');
  const inbox = (await route()).result;
  const id = inbox.conversations[0].id;
  const path = `/conversations/${encodeURIComponent(id)}`;
  const body = { requestId, text: 'Тест только для демофилиала' };
  assert.equal((await route(path, { demoDetailing: false })).status, 404);
  assert.equal((await route(path + '/messages', { body, canUseMessenger: false })).status, 403);
  assert.equal((await route(path + '/messages', { body })).result.message.text, body.text);
  assert.equal((await route(path)).result.messages.at(-1).text, body.text);
  assert.equal(workspace.db.prepare('SELECT count(*) n FROM service_messenger_messages').get().n, 0);
  assert.equal(workspace.db.prepare('SELECT count(*) n FROM service_messenger_connections').get().n, 0);

  let disabled = true;
  let available = true;
  const branchPlugins = {
    requireAvailable(key) {
      assert.equal(key, 'messenger');
      if (!available) throw new RequestError(403, 'Плагин недоступен.', 'BRANCH_PLUGIN_UNAVAILABLE');
    },
    requireEnabled(key) {
      assert.equal(key, 'messenger');
      if (!available) throw new RequestError(403, 'Плагин недоступен.', 'BRANCH_PLUGIN_UNAVAILABLE');
      if (disabled) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED');
    },
    requireNewOperation(key) { this.requireEnabled(key); },
  };
  const lockedInbox = (await route('', { branchPlugins })).result;
  assert.equal(lockedInbox.readOnly, true);
  assert.equal(lockedInbox.notificationUnread, 0);
  assert.equal(lockedInbox.conversations[0].canSend, false);
  assert.deepEqual((await route('', { branchPlugins, editScope: secondScope })).result.conversations, []);
  assert.equal((await route(path, { branchPlugins, editScope: secondScope })).status, 404);
  for (const method of ['GET', 'POST', 'DELETE']) {
    const blockedConnection = await route('/max-connection', { branchPlugins, method, ...(method === 'POST' && { body: {} }) });
    assert.equal(blockedConnection.status, 403);
    assert.equal(blockedConnection.result.code, 'BRANCH_PLUGIN_DISABLED');
  }
  assert.equal((await route('/max-connection/pairing/00000000-0000-0000-0000-000000000000', { branchPlugins, method: 'DELETE' })).status, 200);
  available = false;
  assert.equal((await route('/max-connection', { branchPlugins })).status, 403);
  assert.equal((await route(path, { branchPlugins })).result.messages.at(-1).text, body.text);
  assert.equal((await route(path + '/messages', { branchPlugins, body })).result.message.text, body.text);
  available = true;
  const blocked = await route(path + '/messages', {
    branchPlugins, body: { ...body, requestId: '4aba78b4-bdf7-4881-9000-7e95933eacab' },
  });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.result.code, 'BRANCH_PLUGIN_DISABLED');
  disabled = false;
  assert.equal((await route('/max-connection', { branchPlugins })).status, 200);
  const activeInbox = (await route('', { branchPlugins })).result;
  assert.equal(activeInbox.readOnly, false);
  assert.ok(activeInbox.notificationUnread > 0);
  assert.equal(activeInbox.notificationUnread, activeInbox.unread);
});
