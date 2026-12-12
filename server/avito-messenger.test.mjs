import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createAvitoMessenger } from './avito-messenger.mjs';
import { createAvitoStore } from './avito-store.mjs';
import { createWorkspace } from './crm-workspace.mjs';
import { RequestError } from './orders.mjs';

test('active Avito profiles enter the shared inbox, read history and reply only in their own branch', async (t) => {
  const db = new DatabaseSync(':memory:');
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'service' });
  t.after(() => { workspace.close(); db.close(); });
  const records = createAvitoStore(db, { encryptionKey: randomBytes(32) });
  const branch = { tenantId: 'company-a', branchId: 'branch-a' };
  const elsewhere = { tenantId: 'company-a', branchId: 'branch-b' };
  const outsider = { tenantId: 'company-b', branchId: 'branch-a' };
  const incomingNoticeKey = createHash('sha256').update('chat~fixture\nreceived').digest('hex');
  let branchWebhookId;
  for (const [scope, profileId, accessToken] of [[branch, '11', 'fixture-a'], [elsewhere, '22', 'fixture-b']]) {
    const pending = records.beginConnection({ ...scope, profileId, userId: 'owner',
      tokens: { accessToken, refreshToken: 'fixture-refresh', expiresIn: 1000 } });
    records.activateConnection(pending.attemptId);
    if (scope === branch) {
      branchWebhookId = pending.id;
      records.recordEvent({ id: pending.id, ...scope, profileId }, {
        eventId: incomingNoticeKey,
        payload: { chatId: 'chat~fixture', authorId: '321', type: 'text', created: 1_796_558_400 },
      });
    }
  }
  const timestamp = '2026-12-06T12:00:00.000Z';
  const message = { id: 'received', text: 'Тестовое сообщение', direction: 'incoming', createdAt: timestamp };
  const providerCalls = [];
  const provider = {
    async listChats(token, profile, { offset = 0 }) {
      providerCalls.push(['list', token, profile, offset]);
    return { chats: [{ id: offset ? 'older' : 'chat~fixture', name: 'Клиент', updatedAt: timestamp, unread: 1,
        externalPeerId: '321', profileUrl: 'https://www.avito.ru/user/profile123/profile',
        lastMessageAt: timestamp, notificationName: 'Клиент', ...(!offset && { latestIncoming: {
          id: 'received', createdAt: timestamp, text: 'Тестовое сообщение',
        } }) }],
        nextOffset: offset ? null : 50 };
    },
    async getMessages(token, profile, chat, { offset = 0 }) {
      providerCalls.push(['history', token, profile, chat, offset]);
      return { messages: [offset ? { ...message, id: 'earlier' } : message], nextOffset: offset ? null : 50 };
    },
    async markRead(token, profile, chat) { providerCalls.push(['read', token, profile, chat]); },
    async sendText(token, profile, chat, text) {
      providerCalls.push(['send', token, profile, chat, text]);
      return { id: 'sent', text, direction: 'outgoing', createdAt: timestamp };
    },
  };
  const { forScope } = createAvitoMessenger({ records, provider });

  async function route(scope, suffix, { body, disabled = false, allowed = true } = {}) {
    const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    request.method = body ? 'POST' : 'GET';
    request.headers = { 'content-type': 'application/json' };
    let status, result;
    await workspace.handle(request, {
      writeHead(value) { status = value; }, end(value) { result = JSON.parse(value); },
    }, new URL('/api/messengers' + suffix, 'http://localhost'), {
      tenant: true,
      branchPlugins: { requireNewOperation() {
        if (disabled) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED');
      } },
      messengerChannels: [forScope(scope)],
      requireServiceSession: () => ({ editScope: 'owner', account: { id: 'owner' }, canUseMessenger: allowed }),
    });
    return { status, result };
  }

  assert.equal((await route(branch, '', { allowed: false })).status, 403);
  assert.deepEqual((await route(outsider, '')).result.connections, []);
  const { result: inbox } = await route(branch, '');
  assert.equal(inbox.connections[0].provider, 'avito');
  assert.equal(inbox.channelOffsets.avito, 50);
  assert.equal(inbox.unread, 2);
  assert.equal(inbox.notificationUnread, 2);
  const [chat] = inbox.conversations;
  assert.equal(chat.canSend, true);
  assert.equal(chat.notificationUnread, 1);
  assert.equal(chat.notificationKey, incomingNoticeKey);
  assert.equal(chat.notificationPreview, message.text);
  assert.equal(chat.notificationName, 'Клиент');
  assert.equal(chat.lastMessageAt, timestamp);
  assert.equal(chat.latestIncoming, undefined);
  records.recordEvent({ id: branchWebhookId, ...branch, profileId: '11' }, {
    eventId: 'newer-event',
    payload: { chatId: 'chat~fixture', authorId: '321', type: 'text', created: Date.parse(timestamp) / 1000 + 1 },
  });
  const [unconfirmed] = (await route(branch, '')).result.conversations;
  assert.equal(unconfirmed.notificationKey, 'newer-event');
  assert.equal(unconfirmed.notificationPreview, undefined);
  records.recordEvent({ id: branchWebhookId, ...branch, profileId: '11' }, {
    eventId: 'newest-event',
    payload: { chatId: 'chat~fixture', authorId: '321', type: 'text', created: Date.parse(timestamp) / 1000 + 2,
      content: { text: 'Текст   свежего события' } },
  });
  const [delivered] = (await route(branch, '')).result.conversations;
  assert.equal(delivered.notificationKey, 'newest-event');
  assert.equal(delivered.notificationPreview, 'Текст свежего события');
  const imagePath = `/image/1/1.${'A'.repeat(74)}.${'B'.repeat(43)}`;
  const previewUrl = `https://10.img.avito.st${imagePath}?quality=thumbnail`;
  records.recordEvent({ id: branchWebhookId, ...branch, profileId: '11' }, {
    eventId: 'photo-event',
    payload: { chatId: 'chat~fixture', authorId: '321', type: 'image', created: Date.parse(timestamp) / 1000 + 3,
      content: { image: { sizes: { '140x105': previewUrl, '1280x960': `https://90.img.avito.st${imagePath}` } } } },
  });
  const [photo] = (await route(branch, '')).result.conversations;
  assert.equal(photo.notificationKey, 'photo-event');
  assert.deepEqual(photo.notificationAttachment, { kind: 'photo', name: 'Фотография', previewUrl });
  assert.equal(chat.profileUrl, 'https://www.avito.ru/user/profile123/profile');
  assert.equal(chat.externalPeerId, undefined);
  const path = '/conversations/' + encodeURIComponent(chat.id);
  const tag = { action: 'add', tag: 'Постоянный клиент' };
  assert.equal((await route(elsewhere, path + '/tags', { body: tag })).status, 404);
  assert.equal((await route(branch, path + '/tags', { disabled: true, body: tag })).status, 403);
  assert.deepEqual((await route(branch, path + '/tags', { body: tag })).result.tags, [tag.tag]);
  const [older] = (await route(branch, '?channel=avito&offset=50')).result.conversations;
  assert.equal(older.id.endsWith(':older'), true);
  assert.deepEqual(older.tags, [tag.tag]);
  assert.equal((await route(branch, path + '/contact')).result.conversation.id, chat.id);
  const tagged = '/tagged?query=' + encodeURIComponent('ПОСТОЯННЫЙ');
  assert.equal((await route(branch, tagged)).result.conversations[0].profileUrl, chat.profileUrl);
  assert.deepEqual((await route(elsewhere, tagged)).result.conversations, []);
  assert.deepEqual((await route(outsider, tagged)).result.conversations, []);
  assert.equal((await route(elsewhere, path)).status, 404);
  assert.equal((await route(outsider, path)).status, 404);
  assert.deepEqual((await route(branch, path)).result.messages, [message]);
  assert.equal((await route(branch, path + '?offset=50')).result.messages[0].id, 'earlier');
  assert.equal((await route(branch, path + '/read', { body: { through: message.id } })).status, 200);
  assert.equal((await route(branch, '', { disabled: true })).result.conversations[0].canSend, false);
  const send = { requestId: randomUUID(), text: 'Тестовый ответ' };
  assert.equal((await route(branch, path + '/messages', { disabled: true, body: send })).status, 403);
  assert.equal((await route(elsewhere, path + '/messages', { body: send })).status, 404);
  assert.equal((await route(branch, path + '/messages', { body: send })).result.message.id, 'sent');
  assert.equal((await route(branch, path + '/messages', { body: send })).result.message.id, 'sent');
  assert.equal(providerCalls.filter(([type]) => type === 'send').length, 1);
  assert.ok(providerCalls.every(([, token, profile]) => token === 'fixture-a' && profile === '11'));
});

test('Avito updates the inbox receipt without opening a thread and isolates it by branch, grant and message', async () => {
  const branch = { tenantId: 'company', branchId: 'first' };
  const sibling = { tenantId: 'company', branchId: 'second' };
  const grants = {
    first: { id: randomUUID(), connectionId: randomUUID(), profileId: '123', tokens: { accessToken: 'branch-token', expiresAt: 60_000 } },
    second: { id: randomUUID(), connectionId: randomUUID(), profileId: '456', tokens: { accessToken: 'other-token', expiresAt: 60_000 } },
  };
  const deliveryUpdatedAt = '2026-12-06T12:15:00.000Z';
  const firstProbe = Promise.withResolvers();
  const requests = [];
  let latest = 'sent';
  let now = 0;
  const provider = {
    async listChats() {
      return { chats: [{ id: 'one', unread: 0, lastMessageId: latest, lastMessageDeliveryStatus: 'sent' }], nextOffset: null };
    },
    async getMessages(token, profile, chat, pages) {
      assert.deepEqual(pages, { limit: 1 });
      requests.push([token, profile, chat]);
      return token === 'branch-token' ? firstProbe.promise : { messages: [] };
    },
  };
  const records = {
    connections: ({ branchId }) => [{ id: grants[branchId].connectionId, profileId: grants[branchId].profileId }],
    activeGrant: ({ branchId }) => grants[branchId],
    listEvents: () => [],
  };
  const messenger = createAvitoMessenger({ provider, records, clock: () => now });
  const scoped = messenger.forScope(branch);
  const options = { readOnly: false, authorize() {}, offset: 0 };
  const inbox = async (target = scoped) => (await target.inbox(options)).conversations[0];
  const chat = await inbox();
  assert.equal(chat.lastMessageDeliveryStatus, 'sent');
  assert.equal(chat.lastMessageId, undefined);
  await Promise.all([inbox(), inbox(), inbox()]);
  assert.deepEqual(requests, [['branch-token', '123', 'one']]);
  firstProbe.resolve({ messages: [{ id: latest, direction: 'outgoing', deliveryStatus: 'read', deliveryUpdatedAt }] });
  await new Promise(setImmediate);
  const updated = await inbox();
  assert.equal(updated.lastMessageDeliveryStatus, 'read');
  assert.equal(updated.deliveryUpdatedAt, deliveryUpdatedAt);
  assert.equal((await inbox(messenger.forScope(sibling))).lastMessageDeliveryStatus, 'sent');
  latest = 'later';
  now += 3_000;
  messenger.invalidate(branch);
  const later = await inbox();
  assert.equal(later.lastMessageDeliveryStatus, 'sent');
  assert.equal(later.deliveryUpdatedAt, undefined);
  await new Promise(setImmediate);
  assert.deepEqual(requests, [
    ['branch-token', '123', 'one'],
    ['other-token', '456', 'one'],
    ['branch-token', '123', 'one'],
  ]);
  assert.equal((await inbox()).lastMessageDeliveryStatus, 'sent');
  latest = 'sent';
  grants.first = { ...grants.first, id: randomUUID(), tokens: { ...grants.first.tokens, accessToken: 'replacement-token' } };
  assert.equal((await inbox()).lastMessageDeliveryStatus, 'sent');
});

test('Avito limits background reads, rotates profiles and backs off on provider limits and denied access', async () => {
  const grants = ['100', '200', '300'].map(profileId => ({
    id: randomUUID(), connectionId: randomUUID(), profileId,
    tokens: { accessToken: 'token-' + profileId, expiresAt: 600_000 },
  }));
  const records = {
    connections: () => grants.map(grant => ({ id: grant.connectionId, profileId: grant.profileId })),
    activeGrant: (_, { connectionId, generationId }) => grants.find(grant => grant.connectionId === connectionId || grant.id === generationId),
    listEvents: () => [],
  };
  const readAt = '2026-12-06T12:15:00.000Z';
  const requests = [];
  let now = 0;
  let auth = true;
  const provider = {
    async listChats() {
      return { chats: ['first', 'second', 'third'].map(id => ({
        id, unread: 0, lastMessageId: 'message-' + id, lastMessageDeliveryStatus: 'sent',
      })), nextOffset: null };
    },
    async getMessages(token, profile, chatId, pages) {
      assert.equal(token, 'token-' + profile);
      assert.deepEqual(pages, { limit: 1 });
      requests.push([profile, chatId]);
      if (profile === '300' && chatId === 'first') {
        throw Object.assign(new RequestError(429, 'Avito throttled requests', 'AVITO_RATE_LIMITED'), { retryAfter: 10 });
      }
      if (profile === '100' && chatId === 'first') {
        return { messages: [{ id: 'message-first', direction: 'outgoing', deliveryStatus: 'read', deliveryUpdatedAt: readAt }] };
      }
      if (profile === '100' && chatId === 'second') {
        throw new RequestError(403, 'Avito denied access to history', 'AVITO_ACCESS_DENIED');
      }
      return { messages: [] };
    },
  };
  const messenger = createAvitoMessenger({ provider, records, clock: () => now });
  const scoped = messenger.forScope({ tenantId: 'company', branchId: 'one' });
  const options = { offset: 0, authorize() {}, authorizeReceipt() { if (!auth) throw new RequestError(401, 'Disconnected'); } };
  const poll = async (readOnly = false) => {
    const result = await scoped.inbox({ ...options, readOnly });
    await new Promise(setImmediate);
    return result;
  };
  await poll(true);
  assert.deepEqual(requests, []);
  await poll();
  assert.deepEqual(requests, [['100', 'first'], ['200', 'first']]);
  const { conversations } = await poll();
  assert.equal(conversations.find(chat => chat.threadKey === '100:first').lastMessageDeliveryStatus, 'read');
  assert.equal(conversations.find(chat => chat.threadKey === '200:first').lastMessageDeliveryStatus, 'sent');
  assert.equal(conversations.find(chat => chat.threadKey === '300:first').lastMessageDeliveryStatus, 'sent');
  now += 3_000;
  await poll();
  assert.deepEqual(requests.slice(2), [['300', 'first'], ['100', 'second']]);
  now += 9_000;
  await poll();
  assert.equal(requests.length, 4);
  now += 1_000;
  auth = false;
  await poll();
  assert.equal(requests.length, 4);
  now += 3_000;
  auth = true;
  await poll();
  assert.equal(requests.length, 6);
  assert.ok(requests.slice(4).every(([profile, chatId]) => profile !== '100' && chatId !== 'first'));
  now += 5 * 60_000;
  await poll();
  assert.ok(requests.slice(6).some(([profile]) => profile === '100'));
});

test('Avito combines multiple accounts but routes conversations, webhook notices, pages, and sends to the matching grant', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const records = createAvitoStore(db, { encryptionKey: randomBytes(32) });
  const binding = { tenantId: 'company', branchId: 'one', userId: 'owner' };
  const sibling = { ...binding, branchId: 'two' };
  const connect = (profileId, scope) => {
    const pending = records.beginConnection({ ...scope, profileId, displayName: `Профиль ${profileId}`,
      tokens: { accessToken: 'token-' + profileId, refreshToken: 'fixture', expiresIn: 1000 } });
    records.activateConnection(pending.attemptId);
    records.recordEvent({ id: pending.id, profileId, ...scope }, { eventId: 'same-message-id',
      payload: { chatId: 'shared-chat-id', authorId: '32', content: { text: `От профиля ${profileId}` } } });
    return pending;
  };
  const first = connect('11', binding);
  const second = connect('22', binding);
  const other = connect('33', sibling);
  const idOf = (profile) => 'avito:' + profile.id;
  const received = [];
  const checkProfile = (token, profile, chatId) => {
    assert.equal(token, `token-${profile}`);
    if (chatId !== undefined) assert.equal(chatId, 'shared-chat-id');
  };
  const provider = {
    async listChats(token, profile, { offset }) {
      checkProfile(token, profile);
      if (profile === '11' && offset > 0) return { chats: [], nextOffset: null };
      return { chats: [{ id: offset ? 'older' : 'shared-chat-id', unread: 1 }], nextOffset: profile === '22' && !offset ? 50 : null };
    },
    async getMessages(token, profile, chatId) {
      checkProfile(token, profile, chatId);
      return { messages: [{ id: 'm', text: 'История ' + profile }], nextOffset: null };
    },
    async sendText(token, profile, chatId, text) {
      checkProfile(token, profile, chatId);
      received.push(profile);
      return { id: 'send-' + profile, text };
    },
  };
  const { forScope } = createAvitoMessenger({ provider, records });
  const scoped = forScope(binding);
  const options = { readOnly: false, authorize() {}, offset: 0 };
  const { connections, conversations, accountOffsets } = await scoped.inbox(options);
  assert.deepEqual(connections.map(({ id }) => id).sort(), [idOf(first), idOf(second)].sort());
  assert.deepEqual(accountOffsets, { [idOf(second)]: 50 });
  const getChat = (profile) => conversations.find(({ connectionId }) => connectionId === idOf(profile));
  for (const profile of [first, second]) {
    const chat = getChat(profile);
    assert.equal(chat.id, `${idOf(profile)}:shared-chat-id`);
    assert.equal(chat.accountName, `Профиль ${profile.profileId}`);
    assert.equal(chat.notificationPreview, `От профиля ${profile.profileId}`);
    const history = await scoped.messages(chat.id, options);
    assert.equal(history.messages[0].text, `История ${profile.profileId}`);
    await scoped.send(chat.id, { requestId: randomUUID(), text: 'Тест отправки' }, options.authorize);
  }
  assert.deepEqual(received, ['11', '22']);
  assert.equal((await scoped.messages(`avito:${first.attemptId}:shared-chat-id`, options)).messages[0].text, 'История 11');
  const accountPage = await scoped.inbox({ ...options, offset: 50, connectionId: idOf(second) });
  assert.deepEqual(accountPage.connections.map(({ id }) => id), [idOf(second)]);
  assert.deepEqual(accountPage.conversations.map(({ id }) => id), [idOf(second) + ':older']);
  await assert.rejects(scoped.inbox({ ...options, connectionId: idOf(other) }), { status: 404 });
  await assert.rejects(scoped.messages(idOf(other) + ':shared-chat-id', options), { status: 404 });
});
