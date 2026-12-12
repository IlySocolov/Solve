import assert from 'node:assert/strict';
import test from 'node:test';
import { AVITO_CALLBACK_URL, AVITO_SCOPES, createAvitoProvider } from './avito-provider.mjs';

const options = { clientId: 'test-app-id', clientSecret: 'test-app-secret' };
const tokenReply = {
  access_token: 'test-access-token', refresh_token: 'test-refresh-token', expires_in: 86_400,
  token_type: 'Bearer', scope: AVITO_SCOPES.join(','),
};

test('Avito authorization sends only the client ID, state, and requested permissions to the browser', () => {
  const provider = createAvitoProvider(options);
  const state = 'opaque-test-state';
  const url = new URL(provider.authorizationUrl(state));
  assert.equal(AVITO_CALLBACK_URL, 'https://solveerp.ru/api/integrations/avito/oauth/callback');
  assert.equal(url.origin + url.pathname, 'https://avito.ru/oauth');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    response_type: 'code', pro_users_flow: 'true', client_id: options.clientId,
    scope: 'user:read,messenger:read,messenger:write', state,
  });
  assert.ok(!url.href.includes(options.clientSecret));
});

test('Avito validates tokens and identifies the profile using the server-side bearer token', async () => {
  const calls = [];
  const provider = createAvitoProvider({ ...options, fetchImpl: async (url, request) => {
    calls.push({ url: url.href, ...request });
    if (url.pathname === '/token/') return Response.json(tokenReply);
    if (url.pathname === '/core/v1/accounts/self') return Response.json({ id: 12345, email: 'demo@example.test' });
    assert.fail(`Unexpected Avito route ${url.pathname}`);
  } });
  const tokens = await provider.exchangeCode('test-code');
  assert.deepEqual(tokens, { accessToken: 'test-access-token', refreshToken: 'test-refresh-token', expiresIn: 86_400 });
  assert.deepEqual(await provider.getProfile(tokens.accessToken), { accountId: '12345' });
  assert.deepEqual(await provider.refreshAccessToken(tokens.refreshToken), tokens);

  for (const call of calls) {
    assert.equal(new URL(call.url).origin, 'https://api.avito.ru');
    assert.equal(call.redirect, 'error');
    assert.ok(call.signal instanceof AbortSignal);
  }
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.deepEqual(Object.fromEntries(calls[0].body), {
    grant_type: 'authorization_code', code: 'test-code', client_id: options.clientId, client_secret: options.clientSecret,
  });
  assert.equal(calls[1].method, 'GET');
  assert.equal(calls[1].headers.Authorization, 'Bearer ' + tokens.accessToken);
  assert.deepEqual(Object.fromEntries(calls[2].body), {
    grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: options.clientId, client_secret: options.clientSecret,
  });
});

test('Avito registers and removes a Messenger webhook only for the permanent SOLVE origin', async () => {
  const calls = [];
  const provider = createAvitoProvider({ ...options, fetchImpl: async (url, request) => {
    calls.push({ url: url.href, ...request });
    return Response.json({ ok: true });
  } });
  const url = 'https://solveerp.ru/api/integrations/avito/webhook/example-connection';
  await provider.registerWebhook(tokenReply.access_token, url);
  await provider.unsubscribeWebhook(tokenReply.access_token, url);
  await assert.rejects(provider.registerWebhook(tokenReply.access_token, 'https://solveerp.ru.example.test/webhook'), {
    code: 'AVITO_WEBHOOK_URL_INVALID',
  });
  assert.deepEqual(calls.map((call) => call.url), [
    'https://api.avito.ru/messenger/v3/webhook', 'https://api.avito.ru/messenger/v1/webhook/unsubscribe',
  ]);
  for (const call of calls) {
    assert.equal(call.method, 'POST');
    assert.equal(call.headers.Authorization, 'Bearer ' + tokenReply.access_token);
    assert.deepEqual(JSON.parse(call.body), { url });
  }
});

test('Avito Messenger reads the bound account and sends text to the requested chat', async () => {
  const calls = [];
  const created = 1_767_225_600;
  const createdAt = '2026-01-01T00:00:00.000Z';
  const incoming = { id: 'm1', created, direction: 'in', type: 'text', content: { text: 'Здравствуйте!' } };
  const chat = {
    id: 'u2i-chat_1', updated: created,
    users: [{ id: 12345, name: 'Профиль компании' }, {
      id: 23456, name: 'Клиент', internal: 'raw profile data',
      public_user_profile: { user_id: 23456, url: 'https://avito.ru/user/client_1/profile?source=test' },
    }],
    last_message: incoming,
  };
  const replies = [
    { chats: [chat] },
    chat,
    [incoming, { id: 'm0', created, direction: 'out', type: 'image', content: { image: { url: 'private photo' } } }],
    { id: 'm2', created, type: 'text' },
    { ok: true },
  ];
  const provider = createAvitoProvider({ ...options, fetchImpl: async (url, request) => {
    calls.push({ url, ...request });
    return Response.json(replies[calls.length - 1]);
  } });
  const accessToken = tokenReply.access_token;
  assert.deepEqual(await provider.listChats(accessToken, '12345', { limit: 1, offset: 2, unreadOnly: true }), {
    chats: [{ id: 'u2i-chat_1', name: 'Клиент', preview: 'Здравствуйте!', updatedAt: createdAt, unread: 1,
      externalPeerId: '23456', profileUrl: 'https://avito.ru/user/client_1/profile',
      lastMessageAt: createdAt, notificationName: 'Клиент',
      latestIncoming: { id: 'm1', createdAt, text: 'Здравствуйте!' } }], nextOffset: 3,
  });
  assert.equal((await provider.getChat(accessToken, '12345', chat.id)).profileUrl, 'https://avito.ru/user/client_1/profile');
  assert.deepEqual(await provider.getMessages(accessToken, '12345', chat.id, { limit: 2 }), {
    messages: [
      { id: 'm1', text: 'Здравствуйте!', direction: 'incoming', createdAt },
      { id: 'm0', text: 'Фотография', direction: 'outgoing', createdAt, deliveryStatus: 'sent' },
    ],
    nextOffset: 2,
  });
  assert.deepEqual(await provider.sendText(accessToken, '12345', chat.id, 'Добрый день!'), {
    id: 'm2', text: 'Добрый день!', direction: 'outgoing', createdAt, deliveryStatus: 'sent',
  });
  assert.deepEqual(await provider.markRead(accessToken, '12345', chat.id), { ok: true });

  assert.deepEqual(calls.map(({ method, url }) => [method, url.pathname]), [
    ['GET', '/messenger/v2/accounts/12345/chats'],
    ['GET', '/messenger/v2/accounts/12345/chats/u2i-chat_1'],
    ['GET', '/messenger/v3/accounts/12345/chats/u2i-chat_1/messages/'],
    ['POST', '/messenger/v1/accounts/12345/chats/u2i-chat_1/messages'],
    ['POST', '/messenger/v1/accounts/12345/chats/u2i-chat_1/read'],
  ]);
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), {
    limit: '1', offset: '2', unread_only: 'true', chat_types: 'u2i,u2u,a2u',
  });
  assert.deepEqual(Object.fromEntries(calls[2].url.searchParams), { limit: '2', offset: '0' });
  assert.equal(calls[3].headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[3].body), { type: 'text', message: { text: 'Добрый день!' } });
  assert.equal(calls[4].body, undefined);
  for (const call of calls) {
    assert.equal(call.url.origin, 'https://api.avito.ru');
    assert.equal(call.headers.Authorization, `Bearer ${accessToken}`);
    assert.equal(call.redirect, 'error');
    assert.ok(call.signal instanceof AbortSignal);
  }
});

test('Avito Messenger uses only approved chat image renditions and V3 counterparty read timestamps', async () => {
  const created = 1_767_225_600;
  const read = created + 3;
  const previewUrl = 'https://img.k.avito.ru/chat/640x480/valid.jpg';
  const thumbnail = 'https://img.k.avito.ru/chat/140x105/valid.jpg';
  const streamUrl = 'https://img.k.avito.ru/chat/1280x960/valid.jpg?token=short-lease';
  const photo = { id: 'photo', created, direction: 'in', type: 'image', is_read: true, read,
    content: { image: { sizes: { '32x32': 'https://img.k.avito.ru/chat/32x32/valid.jpg', '140x105': thumbnail,
      '640x480': previewUrl, '1280x960': streamUrl, '2000x1500': 'https://img.k.avito.ru.example.test/chat/2000x1500/foreign.jpg',
      '3000x2000': 'https://img.k.avito.ru/user/other.jpg', '4000x3000': 'https://user@img.k.avito.ru/chat/4000x3000/creds.jpg',
      '5000x4000': 'http://img.k.avito.ru/chat/5000x4000/insecure.jpg', '6000x4500': 'https://img.k.avito.ru/chat/6000x4500/unsafe.svg' } } } };
  const sent = { id: 'sent', created, direction: 'out', type: 'text', is_read: true, read: null, content: { text: 'Ответ' } };
  const readByPeer = { ...sent, id: 'read', is_read: false, read };
  const video = { ...photo, id: 'video', type: 'video', content: {} };
  const provider = createAvitoProvider({ ...options, fetchImpl: async (url) => Response.json(url.pathname.includes('/messages/')
    ? [photo, sent, readByPeer, video]
    : { chats: [{ id: 'incoming-chat', last_message: photo }, { id: 'outgoing-chat', last_message: readByPeer }] }) });
  const { messages } = await provider.getMessages(tokenReply.access_token, '999', 'chat-id');
  assert.deepEqual(messages[0], { id: 'photo', text: '', direction: 'incoming', createdAt: '2026-01-01T00:00:00.000Z',
    attachment: { kind: 'photo', name: 'Фотография', type: 'image/jpeg', size: 0, previewUrl, streamUrl } });
  assert.equal(messages[1].deliveryStatus, 'sent');
  assert.equal(messages[1].deliveryUpdatedAt, undefined);
  assert.equal(messages[2].deliveryStatus, 'read');
  assert.equal(messages[2].deliveryUpdatedAt, '2026-01-01T00:00:03.000Z');
  assert.equal(messages[3].attachment, undefined);
  assert.equal(messages[3].text, 'Видео');

  const { chats: [incomingChat, outgoingChat] } = await provider.listChats(tokenReply.access_token, '999');
  assert.deepEqual(incomingChat.latestIncoming.attachment, { kind: 'photo', name: 'Фотография', previewUrl: thumbnail });
  assert.equal(outgoingChat.lastMessageId, readByPeer.id);
  assert.equal(outgoingChat.lastMessageDeliveryStatus, 'sent');
  assert.equal(outgoingChat.deliveryUpdatedAt, undefined);
});

test('Avito Messenger renders signed extensionless CDN photos and rejects unexpected addresses', async () => {
  const imagePath = `/image/1/1.${'A_b-'.repeat(18)}Aw.${'B'.repeat(43)}`;
  const thumbnail = `https://10.img.avito.st${imagePath}?quality=thumbnail`;
  const previewUrl = `https://10.img.avito.st${imagePath}?quality=preview`;
  const streamUrl = `https://90.img.avito.st${imagePath}`;
  const invalid = {
    '2000x1500': `https://10.img.avito.st.example.test${imagePath}`,
    '2100x1500': `https://edge.img.avito.st${imagePath}`,
    '2200x1500': `https://90.img.avito.st:8443${imagePath}`,
    '2300x1500': `https://user@10.img.avito.st${imagePath}`,
    '2400x1500': `http://90.img.avito.st${imagePath}`,
    '2500x1500': `https://90.img.avito.st${imagePath}#fragment`,
    '2600x1500': `https://10.img.avito.st${imagePath}.svg`,
    '2700x1500': `https://90.img.avito.st${imagePath.replace('/image/1/', '/user/1/')}`,
    '2800x1500': `https://90.img.avito.st${imagePath.replace('A_b-', '%2F')}`,
  };
  const photo = { id: 'cdn-photo', created: 1_767_225_600, direction: 'in', type: 'image', content: { image: {
    sizes: { '140x105': thumbnail, '640x480': previewUrl, '1280x960': streamUrl, ...invalid },
  } } };
  const unsafeOnly = { ...photo, id: 'unsafe-photo', content: { image: { sizes: invalid } } };
  const provider = createAvitoProvider({ ...options, fetchImpl: async (url) => Response.json(url.pathname.includes('/messages/')
    ? [photo, unsafeOnly] : { chats: [{ id: 'cdn-chat', last_message: photo }] }) });

  const { messages: [image, unsafe] } = await provider.getMessages(tokenReply.access_token, '999', 'cdn-chat');
  assert.deepEqual(image.attachment, { kind: 'photo', name: 'Фотография', type: 'image/webp', size: 0, previewUrl, streamUrl });
  assert.equal(image.text, '');
  assert.equal(unsafe.attachment, undefined);
  assert.equal(unsafe.text, 'Фотография');
  const { chats: [chat] } = await provider.listChats(tokenReply.access_token, '999');
  assert.deepEqual(chat.latestIncoming.attachment, { kind: 'photo', name: 'Фотография', previewUrl: thumbnail });
});

test('Avito rejects an off-platform link and avoids attributing group profiles', async () => {
  const peer = { id: 123, name: 'Профиль', public_user_profile: { url: 'https://avito.ru.example.test/user/x/profile' } };
  const other = { id: 321, name: 'Другой', public_user_profile: { url: 'https://avito.ru/user/x/profile' } };
  const provider = createAvitoProvider({ ...options, fetchImpl: async () => Response.json({
    chats: [{ id: 'direct', users: [peer] }, { id: 'group', users: [peer, other] }],
  }) });
  const { chats: [direct, group] } = await provider.listChats(tokenReply.access_token, '999');
  assert.equal(direct.externalPeerId, '123');
  assert.equal(direct.profileUrl, undefined);
  assert.equal(group.externalPeerId, undefined);
  assert.equal(group.profileUrl, undefined);
});

test('Avito exposes a list message time without treating outgoing text or subscription notices as incoming', async () => {
  const created = 1_767_225_600;
  const message = { id: 'm1', created, type: 'text' };
  const provider = createAvitoProvider({ ...options, fetchImpl: async () => Response.json({
    chats: [
      { id: 'out', last_message: { ...message, direction: 'out', content: { text: 'Ответ сотрудника' } } },
      { id: 'gated', last_message: { ...message, direction: 'in', content: {
        text: 'Перейдите на подписку с API мессенджера, чтобы получить доступ к чатам',
      } } },
    ],
  }) });
  const { chats } = await provider.listChats(tokenReply.access_token, '999');
  for (const chat of chats) {
    assert.equal(chat.lastMessageAt, '2026-01-01T00:00:00.000Z');
    assert.equal(chat.latestIncoming, undefined);
  }
});
test('Avito Messenger limits contact with the provider and hides upstream error details', async () => {
  const guarded = createAvitoProvider({ ...options, fetchImpl: async () => assert.fail('Unexpected Avito network call') });
  const accessToken = tokenReply.access_token;
  await assert.rejects(guarded.listChats(accessToken, '..'), { code: 'AVITO_PROFILE_INVALID' });
  await assert.rejects(guarded.listChats(undefined, '12345'), { code: 'AVITO_INVALID_RESPONSE' });
  await assert.rejects(guarded.listChats(accessToken, '12345', { offset: 1_001 }), { code: 'AVITO_PAGINATION_INVALID' });
  await assert.rejects(guarded.getMessages(accessToken, '12345', '../other-chat'), { code: 'AVITO_CHAT_INVALID' });
  await assert.rejects(guarded.markRead(accessToken, '12345'), { code: 'AVITO_CHAT_INVALID' });
  await assert.rejects(guarded.sendText(accessToken, '12345', 'chat-id', '   '), { code: 'AVITO_TEXT_INVALID' });
  await assert.rejects(guarded.sendText(accessToken, '12345', 'chat-id', 'a'.repeat(1_001)), { code: 'AVITO_TEXT_INVALID' });

  const upstreamMessage = 'Sensitive upstream details';
  for (const [status, code, httpStatus] of [
    [400, 'AVITO_BAD_REQUEST', 409],
    [401, 'AVITO_TOKEN_REJECTED', 502],
    [402, 'AVITO_SUBSCRIPTION_REQUIRED', 409],
    [403, 'AVITO_ACCESS_DENIED', 502],
    [404, 'AVITO_CHAT_NOT_FOUND', 404],
    [429, 'AVITO_RATE_LIMITED', 502],
  ]) {
    const rejected = createAvitoProvider({ ...options, fetchImpl: async () =>
      Response.json({ error: upstreamMessage }, { status, headers: { 'Retry-After': '37' } }) });
    await assert.rejects(rejected.getMessages(accessToken, '12345', 'chat-id'), (error) => {
      assert.equal(error.code, code);
      assert.equal(error.status, httpStatus);
      assert.equal(error.retryAfter, status === 429 ? 37 : undefined);
      assert.ok(!error.message.includes(upstreamMessage));
      return true;
    });
  }
});

test('Avito suppresses provider and transport failure details and rejects invalid grants', async () => {
  const makeProvider = (fetchImpl) => createAvitoProvider({ ...options, fetchImpl });
  const internalText = 'provider echoed sensitive authorization data';
  const rejected = makeProvider(async () => Response.json({ error: internalText }, { status: 400 }));
  await assert.rejects(rejected.exchangeCode('test-code'), (error) =>
    error.code === 'AVITO_REQUEST_REJECTED' && !JSON.stringify(error).includes(internalText) && !error.message.includes(internalText));
  const blocked = makeProvider(async () => { throw new Error(internalText); });
  await assert.rejects(blocked.getProfile(tokenReply.access_token), (error) =>
    error.code === 'AVITO_UNAVAILABLE' && !error.message.includes(internalText) && error.cause === undefined);
  const limited = makeProvider(async () => Response.json({ ...tokenReply, scope: 'user:read,messenger:read' }));
  await assert.rejects(limited.exchangeCode('test-code'), { code: 'AVITO_SCOPE_REQUIRED' });
  const oversized = makeProvider(async () => Response.json({ ...tokenReply, detail: '.'.repeat(65_536) }));
  await assert.rejects(oversized.exchangeCode('test-code'), { code: 'AVITO_INVALID_RESPONSE' });
  const malformed = makeProvider(async () => Response.json({ id: '000123' }));
  await assert.rejects(malformed.getProfile(tokenReply.access_token), { code: 'AVITO_INVALID_RESPONSE' });
});

test('Avito leaves authorization disabled without both configured server credentials', async () => {
  const provider = createAvitoProvider({ clientId: options.clientId, fetchImpl: async () => assert.fail('Unexpected Avito network call') });
  assert.equal(provider.configured, false);
  assert.throws(() => provider.authorizationUrl('state'), { code: 'AVITO_NOT_CONFIGURED' });
  await assert.rejects(provider.exchangeCode('test-code'), { code: 'AVITO_NOT_CONFIGURED' });
});
