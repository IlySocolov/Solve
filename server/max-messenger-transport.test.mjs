import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { maxAttachmentMetadata } from './max-messenger-media.mjs';
import { createMaxTransport } from './max-messenger-transport.mjs';
import { decodeMaxFrame, encodeMaxFrame } from './max-messenger-wire.mjs';

const device = '3886a12b-ac50-4cdc-bd7a-628ffe36c52f';
const accountId = 9007199254740993n;
const chatId = -9007199254740995n;
const firstId = 18446744073709551600n;
const liveId = 18446744073709551601n;
const fixedTime = Date.UTC(2026, 11, 4, 9);

function fixture(replies, uploadFile) {
  const sent = [];
  const socket = new EventEmitter();
  socket.readyState = 0;
  socket.terminate = () => {
    socket.readyState = 3;
    socket.emit('close');
  };
  socket.send = (raw, callback) => {
    const frame = decodeMaxFrame(raw);
    sent.push(frame);
    callback?.();
    const reply = replies.get(frame.opcode);
    if (frame.cmd === 0 && reply !== undefined) {
      queueMicrotask(() => socket.push({ ...frame, cmd: 1, payload: typeof reply === 'function' ? reply(frame) : reply }));
    }
  };
  socket.push = (frame) => socket.emit('message', encodeMaxFrame(frame), true);
  const connect = createMaxTransport(() => {
    queueMicrotask(() => {
      socket.readyState = 1;
      socket.emit('open');
    });
    return socket;
  }, { uploadFile });
  return { connect, sent, socket };
}

function loginData() {
  return {
    token: 'rotated-fixture-session',
    profile: { contact: { id: accountId, names: [{ firstName: 'Учебный', lastName: 'Профиль' }] } },
    contacts: [{ id: 8, names: [{ firstName: 'Учебный клиент' }] }],
    chats: [{ id: chatId, participants: { [accountId]: fixedTime, 8: fixedTime } }],
  };
}

function closeStatus({ startup, ...cause }) {
  assert.ok(Number.isInteger(startup.elapsedMs) && startup.elapsedMs >= 0);
  assert.ok(startup.events.length <= 18);
  let previousMs = 0;
  for (const { ms } of startup.events) {
    assert.ok(Number.isInteger(ms) && ms >= previousMs && ms <= startup.elapsedMs);
    previousMs = ms;
  }
  return cause;
}

test('QR connection imports read-only history, preserves exact IDs, and acknowledges live messages', async () => {
  const initialMessage = { id: firstId, sender: 8, text: 'Тестовое сообщение', time: fixedTime };
  const fake = fixture(new Map([
    [6, {}],
    [19, loginData()],
    [49, { messages: [initialMessage] }],
    [288, () => ({ qrLink: 'https://web.max.ru/qr?fixture=1', expiresAt: Date.now() + 5000, trackId: 'fixture', pollingInterval: 1000 })],
    [289, { status: { loginAvailable: true } }],
    [291, { tokenAttrs: { LOGIN: { token: 'verified-fixture-session' } } }],
  ]));
  const stop = new AbortController();
  const qr = [];
  const updates = [];
  const liveMessageIds = [];
  const firstUpdate = Promise.withResolvers();
  const secondUpdate = Promise.withResolvers();
  const rotated = [];
  const connection = await fake.connect({
    signal: stop.signal,
    onQr: (entry) => qr.push(entry),
    onSession: (entry) => rotated.push(entry),
    onConversation(entry, liveMessageId) {
      updates.push(entry);
      liveMessageIds.push(liveMessageId);
      if (updates.length === 1) firstUpdate.resolve();
      if (updates.length === 2) secondUpdate.resolve();
    },
  });
  try {
    await firstUpdate.promise;
    assert.equal(qr[0].url, 'https://web.max.ru/qr?fixture=1');
    assert.ok(qr[0].expiresAt > Date.now());
    assert.deepEqual(connection.account, { id: String(accountId), name: 'Учебный Профиль' });
    assert.equal(connection.session.token, 'rotated-fixture-session');
    assert.deepEqual(rotated, [connection.session]);
    assert.deepEqual(updates[0], {
      id: String(chatId),
      name: 'Учебный клиент',
      canSend: true,
      messages: [{ id: String(firstId), text: 'Тестовое сообщение', direction: 'incoming', createdAt: new Date(fixedTime).toISOString() }],
      readThrough: String(firstId),
    });
    assert.equal(fake.sent.find((frame) => frame.opcode === 49).payload.chatId, String(chatId));

    fake.socket.push({
      cmd: 0, seq: 77, opcode: 128,
      payload: { chatId, message: { id: liveId, sender: { id: accountId }, text: 'Текст из MAX', time: fixedTime + 1000 } },
    });
    await secondUpdate.promise;
    assert.equal(updates[1].messages[0].id, String(liveId));
    assert.equal(updates[1].messages[0].direction, 'outgoing');
    assert.deepEqual(liveMessageIds, [undefined, String(liveId)]);
    assert.deepEqual(fake.sent.find((frame) => frame.cmd === 1 && frame.opcode === 128).payload,
      { chatId: String(chatId), messageId: String(liveId) });
    assert.ok(fake.sent.every((frame) => [6, 19, 49, 128, 288, 289, 291].includes(frame.opcode)));
  } finally {
    stop.abort();
    assert.deepEqual(closeStatus(await connection.closed), { reason: 'local_abort' });
  }
  assert.equal(fake.socket.readyState, 3);
});

test('MAX setup can authenticate without requesting, ingesting, or acknowledging chats', async () => {
  const fake = fixture(new Map([[6, {}], [19, loginData()]]));
  const stop = new AbortController();
  const connection = await fake.connect({
    saved: { device, token: 'saved-fixture-session' },
    signal: stop.signal,
    maySync: () => false,
    onConversation: () => assert.fail('Unexpected conversation during setup'),
  });
  try {
    assert.equal(connection.syncing, false);
    assert.equal(fake.sent.find(({ opcode }) => opcode === 19).payload.chatsCount, 0);
    fake.socket.push({
      cmd: 0, seq: 77, opcode: 128,
      payload: { chatId, message: { id: liveId, sender: 8, text: 'Текст из MAX', time: fixedTime } },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(fake.sent.every(({ opcode }) => opcode === 6 || opcode === 19));
  } finally {
    stop.abort();
    await connection.closed;
  }
});

test('saved session restores silently, and confirmed rejection never starts QR pairing', async () => {
  const restored = fixture(new Map([[6, {}], [19, { ...loginData(), chats: [] }]]));
  const saved = { device, token: 'saved-fixture-session' };
  const clientSessionId = BigInt(fixedTime);
  const connection = await restored.connect({ saved, clientSessionId, onQr: () => assert.fail('Unexpected QR') });
  assert.equal(connection.session.device, device);
  assert.equal(restored.sent.find((frame) => frame.opcode === 6).payload.clientSessionId, Number(clientSessionId));
  assert.equal(restored.sent.find((frame) => frame.opcode === 19).payload.token, saved.token);
  restored.socket.terminate();
  await connection.closed;

  const revoked = fixture(new Map([[6, {}], [19, { error: 'provider response must stay private' }]]));
  await assert.rejects(revoked.connect({ saved }), (error) => {
    assert.equal(error.code, 'MAX_SESSION_EXPIRED');
    assert.deepEqual(error.closeCause.startup.events.map(({ ms, ...event }) => event).at(-1),
      { event: 'reject', opcode: 19, seq: 2 });
    return true;
  });
  assert.deepEqual(revoked.sent.map((frame) => frame.opcode), [6, 19]);
});

test('aborting QR polling closes immediately and a foreign QR destination is rejected', async () => {
  const stop = new AbortController();
  const waiting = fixture(new Map([[6, {}], [288, () => ({
    qrLink: 'https://web.max.ru/qr', expiresAt: Date.now() + 5000, trackId: 'fixture',
  })]]));
  await assert.rejects(waiting.connect({ signal: stop.signal, onQr: () => stop.abort() }), { code: 'MAX_TRANSPORT_UNAVAILABLE' });
  assert.equal(waiting.socket.readyState, 3);
  assert.deepEqual(waiting.sent.map((frame) => frame.opcode), [6, 288]);

  const foreign = fixture(new Map([[6, {}], [288, () => ({
    qrLink: 'https://web.max.ru.foreign.invalid/qr', expiresAt: Date.now() + 5000, trackId: 'fixture',
  })]]));
  await assert.rejects(foreign.connect({ onQr: () => assert.fail('Unexpected QR') }), { code: 'MAX_QR_UNAVAILABLE' });
});

test('QR expiry ends the current handshake without generating another code', async () => {
  const fake = fixture(new Map([[6, {}], [288, () => ({
    qrLink: 'https://web.max.ru/qr', expiresAt: Date.now() + 40, trackId: 'fixture',
  })]]));
  await assert.rejects(fake.connect(), { code: 'MAX_QR_EXPIRED' });
  assert.deepEqual(fake.sent.map((frame) => frame.opcode), [6, 288]);
  assert.equal(fake.socket.readyState, 3);
});

test('zero unread in the MAX snapshot wins over a stale read mark in a chat with four incoming messages and a reply', async () => {
  const data = loginData();
  const incoming = Array.from({ length: 4 }, (_, index) => ({
    id: firstId + BigInt(index), sender: 8, text: `Входящее ${index + 1}`, time: fixedTime + 1000 * index,
  }));
  const reply = { id: firstId + 4n, sender: accountId, text: 'Ответ', time: fixedTime + 4000 };
  data.chats[0] = {
    ...data.chats[0], participants: { [accountId]: fixedTime - 1000, 8: fixedTime },
    newMessages: 0, lastMessage: reply,
  };
  const fake = fixture(new Map([[6, {}], [19, data], [49, { messages: [...incoming, reply] }]]));
  const imported = Promise.withResolvers();
  const stop = new AbortController();
  const connection = await fake.connect({
    saved, signal: stop.signal, onConversation: (entry) => imported.resolve(entry),
  });
  try {
    const conversation = await imported.promise;
    assert.deepEqual(conversation.messages.map(({ direction }) => direction),
      ['incoming', 'incoming', 'incoming', 'incoming', 'outgoing']);
    assert.equal(conversation.readThrough, String(reply.id));
  } finally {
    stop.abort();
    await connection.closed;
  }
});

test('a positive MAX unread count preserves the unread suffix despite a later read mark', async () => {
  const data = loginData();
  const incoming = Array.from({ length: 4 }, (_, index) => ({
    id: firstId + BigInt(index), sender: 8, text: `Входящее ${index + 1}`, time: fixedTime + 1000 * index,
  }));
  data.chats[0] = {
    ...data.chats[0], participants: { [accountId]: fixedTime + 4000, 8: fixedTime },
    newMessages: 2, lastMessage: incoming.at(-1),
  };
  const fake = fixture(new Map([[6, {}], [19, data], [49, { messages: incoming }]]));
  const imported = Promise.withResolvers();
  const stop = new AbortController();
  const connection = await fake.connect({
    saved, signal: stop.signal, onConversation: (entry) => imported.resolve(entry),
  });
  try {
    const conversation = await imported.promise;
    assert.deepEqual(conversation.messages.map(({ id }) => id), incoming.map(({ id }) => String(id)));
    assert.equal(conversation.readThrough, String(incoming[1].id));
  } finally {
    stop.abort();
    await connection.closed;
  }
});

test('MAX subscribes to closed direct dialogs and updates receipts only for verified peer reads', async () => {
  const data = loginData();
  const groupId = -12;
  data.chats = [
    { ...data.chats[0], type: 'DIALOG', participants: { [accountId]: fixedTime + 2000, 8: fixedTime } },
    { ...data.chats[0], id: groupId, type: 'GROUP' },
  ];
  const subscriptions = new Set();
  const fake = fixture(new Map([[6, {}], [19, data], [32, { contacts: data.contacts }], [49, {}],
    [75, ({ payload }) => {
      assert.equal(payload.subscribe, true);
      subscriptions.add(payload.chatId);
      return null;
    }]]));
  const stop = new AbortController();
  const initial = new Map();
  const synced = Promise.withResolvers();
  let nextUpdate;
  const connection = await fake.connect({ saved, signal: stop.signal, onConversation(entry) {
    if (nextUpdate) nextUpdate.resolve(entry);
    else {
      initial.set(entry.id, entry);
      if (initial.size === data.chats.length) synced.resolve();
    }
  } });

  async function mark(target, reader, time, { opcode = 130, setAsUnread = false, unsolicited = false } = {}) {
    if (!unsolicited) assert.ok(subscriptions.has(String(target)));
    nextUpdate = Promise.withResolvers();
    fake.socket.push({ cmd: 0, seq: 90, opcode, payload: { chatId: target, userId: reader, mark: time, setAsUnread } });
    return nextUpdate.promise;
  }

  try {
    await synced.promise;
    assert.deepEqual([...subscriptions], [String(chatId)]);
    assert.equal(initial.get(String(chatId)).externalPeerId, '8');
    assert.equal(initial.get(String(chatId)).peerReadAt, fixedTime);
    assert.equal(initial.get(String(groupId)).peerReadAt, undefined);
    assert.equal((await mark(chatId, accountId, fixedTime + 5000)).peerReadAt, fixedTime);
    assert.equal((await mark(chatId, 42, fixedTime + 5000)).peerReadAt, fixedTime);
    assert.equal((await mark(chatId, 8, fixedTime + 5000, { opcode: 128 })).peerReadAt, fixedTime);
    assert.equal((await mark(chatId, 8, fixedTime + 5000, { opcode: 135 })).peerReadAt, fixedTime);
    assert.equal((await mark(chatId, 8, fixedTime + 5000, { setAsUnread: true })).peerReadAt, fixedTime);
    assert.equal((await mark(chatId, 8, fixedTime + 6000)).peerReadAt, fixedTime + 6000);
    assert.equal((await mark(groupId, 8, fixedTime + 7000, { unsolicited: true })).peerReadAt, undefined);
  } finally {
    stop.abort();
    await connection.closed;
  }
});

test('a live direct dialog takes the place of the oldest MAX receipt subscription', async () => {
  const data = loginData();
  data.chats = Array.from({ length: 40 }, (_, index) => ({
    id: 100 + index, type: 'DIALOG', participants: { [accountId]: fixedTime, 8: fixedTime },
  }));
  const subscriptions = new Set();
  const fake = fixture(new Map([[6, {}], [19, data], [32, { contacts: data.contacts }], [49, {}],
    [75, ({ payload }) => {
      if (payload.subscribe) subscriptions.add(payload.chatId);
      else subscriptions.delete(payload.chatId);
      assert.ok(subscriptions.size <= 40);
      return null;
    }]]));
  let initialCount = 0;
  const initial = Promise.withResolvers();
  const discovered = Promise.withResolvers();
  const newDialog = { ...data.chats[0], id: 300 };
  const connection = await fake.connect({ saved, onConversation(entry) {
    if (entry.id === String(newDialog.id)) discovered.resolve();
    else if (++initialCount === data.chats.length) initial.resolve();
  } });
  try {
    await initial.promise;
    assert.equal(subscriptions.size, 40);
    fake.socket.push({ cmd: 0, seq: 90, opcode: 135, payload: { chat: newDialog } });
    await discovered.promise;
    assert.equal(subscriptions.size, 40);
    assert.ok(subscriptions.has(newDialog.id));
    assert.ok(subscriptions.has(data.chats[0].id));
    assert.ok(!subscriptions.has(data.chats.at(-1).id));
  } finally {
    fake.socket.terminate();
    const closed = await connection.closed;
    closeStatus(closed);
    for (const opcode of [49, 75]) {
      assert.equal(closed.startup.events.filter(item => item.event === 'request' && item.opcode === opcode).length, 2);
      assert.equal(closed.startup.events.filter(item => item.event === 'reply' && item.opcode === opcode).length, 2);
    }
  }
});

test('MAX traces the login reply, first sync requests and remote close without recording payloads', async () => {
  const data = loginData();
  data.chats[0].type = 'DIALOG';
  const fake = fixture(new Map([
    [6, { secret: 'private fixture handshake' }], [19, data],
    [32, { contacts: data.contacts }], [75, { error: 'private fixture rejection' }],
  ]));
  const connection = await fake.connect({ saved });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const providerSignal = { cmd: 0, seq: 90, opcode: 3, payload: { reason: 'private fixture signal' } };
    fake.socket.push(providerSignal);
    fake.socket.push(providerSignal);
    fake.socket.emit('close', 1000, Buffer.from('private fixture close'));
    const closed = await connection.closed;
    assert.deepEqual(closeStatus(closed), { reason: 'socket_closed', closeCode: 1000 });
    assert.deepEqual(closed.startup.events.map(({ ms, ...event }) => event), [
      { event: 'open' },
      { event: 'request', opcode: 6, seq: 1 },
      { event: 'reply', opcode: 6, seq: 1 },
      { event: 'request', opcode: 19, seq: 2 },
      { event: 'reply', opcode: 19, seq: 2 },
      { event: 'request', opcode: 75, seq: 3 },
      { event: 'request', opcode: 32, seq: 4 },
      { event: 'reject', opcode: 75, seq: 3 },
      { event: 'reply', opcode: 32, seq: 4 },
      { event: 'request', opcode: 49, seq: 5 },
      { event: 'provider_reconnect', opcode: 3 },
    ]);
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('a live message included in initial history is delivered only during live replay and remains unread', async () => {
  const data = loginData();
  const previous = { id: firstId, sender: 8, text: 'Прочитанное', time: fixedTime };
  const incoming = { id: liveId, sender: 8, text: 'Непрочитанное', time: fixedTime + 1000 };
  data.chats = [{ ...data.chats[0], participants: { [accountId]: fixedTime + 2000, 8: 0 },
    newMessages: 0, lastMessage: previous }];
  const fake = fixture(new Map([[6, {}], [19, data], [49, () => {
    fake.socket.push({
      cmd: 0, seq: 5, opcode: 128,
      payload: { chatId, message: incoming },
    });
    return { messages: [previous, incoming] };
  }]]));
  const stop = new AbortController();
  const updates = [];
  const liveMessageIds = [];
  const finished = Promise.withResolvers();
  const connection = await fake.connect({
    saved,
    signal: stop.signal,
    onConversation(entry, liveMessageId) {
      updates.push(entry);
      liveMessageIds.push(liveMessageId);
      if (updates.length === 2) finished.resolve();
    },
  });
  try {
    await finished.promise;
    assert.deepEqual(updates.map((entry) => entry.messages.map(({ id }) => id)), [[String(firstId)], [String(liveId)]]);
    assert.deepEqual(liveMessageIds, [undefined, String(liveId)]);
    assert.equal(updates[0].readThrough, String(firstId));
    assert.equal(updates[1].readThrough, String(firstId));
  } finally {
    stop.abort();
    await connection.closed;
  }
});

test('MAX wire handles compressed blocks, exact JSON IDs, and rejects broken frames', () => {
  const frame = encodeMaxFrame({ cmd: 0, seq: 1, opcode: 128, payload: { id: liveId } });
  const body = frame.subarray(10);
  const literals = body.length >= 15 ? [240, body.length - 15] : [body.length << 4];
  const compressed = Buffer.concat([frame.subarray(0, 10), Buffer.from(literals), body]);
  compressed[6] = 1;
  compressed.writeUIntBE(compressed.length - 10, 7, 3);
  assert.equal(decodeMaxFrame(compressed).payload.id, String(liveId));
  assert.equal(decodeMaxFrame(Buffer.from(`{"payload":{"id":${liveId},"text":"id ${liveId}"}}`), false).payload.text, `id ${liveId}`);
  assert.equal(decodeMaxFrame(Buffer.from(`{"payload":{"id":${liveId}}}`), false).payload.id, String(liveId));
  assert.throws(() => decodeMaxFrame(frame.subarray(0, -1)), /frame length/);
});

const saved = { device, token: 'saved-fixture-token' };

test('MAX keeps sending and receiving after timeouts subscribing and loading contacts, history, and video', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const data = loginData();
  delete data.contacts;
  data.chats[0].type = 'DIALOG';
  data.chats[0].lastMessage = { id: firstId, sender: 8, time: fixedTime, text: '',
    attaches: [{ _type: 'VIDEO', videoId: 321, token: 'fixture-video-token' }] };
  const fake = fixture(new Map([[6, {}], [19, data], [64, {
    message: { id: liveId, chatId, time: fixedTime, text: 'Ответ из CRM' },
  }]]));
  const updates = [];
  const subscriptionRequests = () => fake.sent.filter(({ opcode }) => opcode === 75).length;
  const connection = await fake.connect({ saved, onConversation: (entry) => updates.push(entry) });
  try {
    assert.equal(subscriptionRequests(), 1);
    for (const opcode of [32, 49, 83]) {
      assert.ok(fake.sent.some((frame) => frame.opcode === opcode));
      t.mock.timers.tick(20_000);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(fake.socket.readyState, 1);
    }
    assert.equal(updates[0].messages[0].attachment.kind, 'video');
    assert.equal(updates[0].messages[0].attachment.streamUrl, undefined);

    fake.socket.push({ cmd: 0, seq: 77, opcode: 128, payload: { chatId,
      message: { id: liveId, sender: 8, text: 'Сообщение MAX', time: fixedTime + 1000 } } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(updates.at(-1).messages[0].text, 'Сообщение MAX');
    assert.equal(subscriptionRequests(), 1);
    t.mock.timers.tick(20_000);
    assert.equal(subscriptionRequests(), 1);
    fake.socket.push({ cmd: 0, seq: 78, opcode: 128, payload: { chatId,
      message: { id: liveId + 1n, sender: 8, text: 'Следующее сообщение MAX', time: fixedTime + 2000 } } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(subscriptionRequests(), 2);
    assert.equal(updates.at(-1).messages[0].text, 'Следующее сообщение MAX');
    const sent = await connection.sendMessage({ conversationId: String(chatId), text: 'Ответ из CRM', clientId: 41 });
    assert.equal(sent.text, 'Ответ из CRM');
    assert.equal(subscriptionRequests(), 2);
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('MAX closes the socket on a heartbeat timeout so the account can reconnect', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const fake = fixture(new Map([[6, {}], [19, loginData()], [49, {}]]));
  const connection = await fake.connect({ saved });
  try {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(30_000);
    assert.ok(fake.sent.some(({ cmd, opcode }) => cmd === 0 && opcode === 1));
    assert.equal(fake.socket.readyState, 1);
    t.mock.timers.tick(20_000);
    assert.equal(fake.socket.readyState, 3);
    assert.deepEqual(closeStatus(await connection.closed), { reason: 'heartbeat_timeout', opcode: 1 });
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('MAX distinguishes an explicit heartbeat rejection from a timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const fake = fixture(new Map([[6, {}], [19, loginData()], [49, {}], [1, { error: 'private fixture response' }]]));
  const connection = await fake.connect({ saved });
  try {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(30_000);
    assert.deepEqual(closeStatus(await connection.closed), { reason: 'heartbeat_rejected', opcode: 1 });
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('MAX exposes sanitized causes for socket close, socket error, and invalid frames', async (t) => {
  const cases = [
    ['numeric close code', (socket) => socket.emit('close', 1008, Buffer.from('private fixture reason')),
      { reason: 'socket_closed', closeCode: 1008 }],
    ['invalid close code', (socket) => socket.emit('close', 'private fixture code'), { reason: 'socket_closed' }],
    ['socket error', (socket) => socket.emit('error', new Error('private fixture error')), { reason: 'socket_error' }],
    ['invalid frame', (socket) => socket.emit('message', Buffer.from('private fixture frame'), true), { reason: 'invalid_frame' }],
  ];
  for (const [label, trigger, cause] of cases) {
    await t.test(label, async () => {
      const fake = fixture(new Map([[6, {}], [19, loginData()], [49, {}]]));
      const connection = await fake.connect({ saved });
      try {
        trigger(fake.socket);
        assert.deepEqual(closeStatus(await connection.closed), cause);
      } finally {
        fake.socket.terminate();
        await connection.closed;
      }
    });
  }
});

test('MAX handshake timeout carries the sanitized cause before the connection is ready', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = fixture(new Map());
  const failed = assert.rejects(fake.connect({ saved }), (error) => {
    assert.equal(error.code, 'MAX_TRANSPORT_UNAVAILABLE');
    assert.deepEqual(closeStatus(error.closeCause), { reason: 'handshake_timeout', opcode: 6 });
    return true;
  });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(20_000);
  await failed;
});

test('MAX send timeout keeps delivery uncertain and exposes only the critical opcode', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = fixture(new Map([[6, {}], [19, loginData()], [49, {}]]));
  const connection = await fake.connect({ saved });
  try {
    const failed = assert.rejects(connection.sendMessage({ conversationId: String(chatId), text: 'Учебный ответ', clientId: 55 }),
      { code: 'MAX_DELIVERY_UNCERTAIN' });
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(20_000);
    await failed;
    assert.deepEqual(closeStatus(await connection.closed), { reason: 'request_timeout', opcode: 64 });
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('MAX photo selects a valid alternate preview when its main URL is unusable', () => {
  const main = 'https://i.oneme.ru/i?r=main';
  const alternate = 'https://i.oneme.ru/i?r=alternate';
  const photo = (baseUrl, url) => maxAttachmentMetadata({ attaches: [{ _type: 'PHOTO', baseUrl, url }] });
  assert.equal(photo(main, alternate).previewUrl, main);
  for (const invalid of ['', 'https://i.oneme.ru/i?expires=1600000000000', 'https://i.oneme.ru.example.test/photo.jpg']) {
    assert.equal(photo(invalid, alternate).previewUrl, alternate);
  }
  assert.deepEqual(photo('', 'https://i.oneme.ru.example.test/photo.jpg'), {
    name: 'Фото', size: 0, type: 'image/jpeg', kind: 'photo',
  });
});

test('MAX imports the photo preview and resolves an allowlisted video stream without returning the provider token', async () => {
  const photoPreview = 'https://i.oneme.ru/i?r=photo-fixture';
  const poster = 'https://pimg.mycdn.me/getImage?fixture=poster';
  const stream = 'https://maxvd438.okcdn.ru/?expires=4070908800000&fixture=video';
  const videoToken = 'video-fixture-token-not-returned';
  const videoId = 9007199254740995n;
  const photo = { id: firstId, sender: 8, text: '', time: fixedTime,
    attaches: [{ _type: 'PHOTO', baseUrl: photoPreview, photoToken: 'photo-fixture-token-not-returned' }] };
  const video = { id: 322, sender: 8, text: '', time: fixedTime + 1000,
    attaches: [{ _type: 'VIDEO', videoId, token: videoToken, thumbnail: poster }] };
  const fake = fixture(new Map([
    [6, {}], [19, loginData()], [49, { messages: [photo, video] }],
    [83, { MP4_720: 'https://maxvd438.okcdn.ru.example.test/video.mp4',
      MP4_480: 'https://maxvd438.okcdn.ru/?expires=1600000000000', MP4_240: stream }],
  ]));
  const stop = new AbortController();
  const imported = Promise.withResolvers();
  const hydrated = Promise.withResolvers();
  const connection = await fake.connect({ saved, signal: stop.signal, onConversation(entry, incomingEventId) {
    const update = { entry, incomingEventId };
    if (entry.messages.some(({ attachment }) => attachment?.streamUrl)) hydrated.resolve(update);
    else imported.resolve(update);
  } });
  try {
    const initial = await imported.promise;
    assert.deepEqual(initial.entry.messages.map(({ attachment }) => attachment), [
      { name: 'Фото', size: 0, type: 'image/jpeg', kind: 'photo', previewUrl: photoPreview },
      { name: 'Видео', size: 0, type: 'video/mp4', kind: 'video', previewUrl: poster },
    ]);
    const playable = await hydrated.promise;
    assert.equal(playable.entry.messages[0].id, String(video.id));
    assert.equal(playable.entry.messages[0].attachment.streamUrl, stream);
    assert.equal(playable.incomingEventId, undefined);
    assert.equal(JSON.stringify({ initial, playable }).includes('fixture-token-not-returned'), false);
    assert.deepEqual(fake.sent.find(({ opcode }) => opcode === 83)?.payload, {
      videoId: String(videoId), token: videoToken, chatId: String(chatId), messageId: video.id,
    });
  } finally {
    stop.abort();
    await connection.closed;
  }
});

test('outgoing text uses the supplied deduplication ID and honors the final permission check', async () => {
  const fake = fixture(new Map([[6, {}], [19, loginData()], [49, {}], [64, {
    message: { id: liveId, chatId, time: fixedTime, text: 'Ответ из CRM' },
  }]]));
  const connection = await fake.connect({ saved });
  try {
    const request = { conversationId: String(chatId), text: 'Ответ из CRM', clientId: 99 };
    const authError = new Error('test access revoked');
    await assert.rejects(connection.sendMessage({ ...request, authorize: () => { throw authError; } }), (error) => error === authError);
    assert.equal(fake.sent.filter((frame) => frame.opcode === 64).length, 0);
    const message = await connection.sendMessage({ ...request, authorize: async () => {
      assert.equal(fake.sent.filter((frame) => frame.opcode === 64).length, 0);
    } });
    assert.deepEqual(message, {
      id: String(liveId), text: request.text, direction: 'outgoing', createdAt: new Date(fixedTime).toISOString(),
    });
    const sent = fake.sent.filter((frame) => frame.opcode === 64);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].payload, {
      chatId: String(chatId), message: { text: request.text, cid: 99, elements: [], attaches: [] }, notify: true,
    });
    await assert.rejects(connection.sendMessage({ ...request, conversationId: '37' }), { code: 'MAX_CONVERSATION_UNKNOWN' });
    await assert.rejects(connection.sendMessage({ ...request, clientId: 0 }), { code: 'MAX_MESSAGE_INVALID' });
    assert.equal(fake.sent.filter((frame) => frame.opcode === 64).length, 1);
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('ambiguous and explicit send failures are distinguished and are never retried', async () => {
  for (const [result, code] of [[{}, 'MAX_DELIVERY_UNCERTAIN'], [{ error: 'private upstream detail' }, 'MAX_SEND_REJECTED']]) {
    const fake = fixture(new Map([[6, {}], [19, loginData()], [49, {}], [64, result]]));
    const connection = await fake.connect({ saved });
    try {
      await assert.rejects(connection.sendMessage({ conversationId: String(chatId), text: 'Учебный ответ', clientId: 1 }), { code });
      assert.equal(fake.sent.filter((frame) => frame.opcode === 64).length, 1);
    } finally {
      fake.socket.terminate();
      await connection.closed;
    }
  }
});

test('a file is uploaded to an authorized slot and confirmed by MAX before the permission recheck and send', async () => {
  const id = 9007199254740999n;
  const bytes = Buffer.from('учебный файл');
  const replies = new Map([[6, {}], [19, loginData()], [49, {}], [87, {
    info: [{ fileId: id, url: 'https://fu.oneme.ru/upload?fixture=1' }],
  }], [64, { message: { id: liveId, chatId, time: fixedTime } }]]);
  const sequence = [];
  const fake = fixture(replies, async (url, file, signal) => {
    assert.equal(url.hostname, 'fu.oneme.ru');
    assert.equal(url.protocol, 'https:');
    assert.equal(file.name, 'Акт.pdf');
    assert.equal(file.type, 'application/pdf');
    assert.deepEqual(file.bytes, bytes);
    assert.equal(signal.aborted, false);
    sequence.push('upload');
    fake.socket.push({ cmd: 0, seq: 100, opcode: 136, payload: { fileId: id } });
  });
  const connection = await fake.connect({ saved });
  try {
    await assert.rejects(connection.sendMessage({
      conversationId: String(chatId), attachment: { name: 'Акт.pdf', type: 'application/pdf', bytes }, clientId: 100,
      authorize: () => { throw Object.assign(new Error('Revoked'), { code: 'MAX_SEND_ACCESS_CHANGED' }); },
    }), { code: 'MAX_SEND_ACCESS_CHANGED' });
    assert.deepEqual(sequence, []);
    assert.equal(fake.sent.some((frame) => frame.opcode === 64), false);
    const message = await connection.sendMessage({
      conversationId: String(chatId), attachment: { name: 'Акт.pdf', type: 'application/pdf', bytes }, clientId: 101,
      authorize: () => sequence.push('authorize'),
    });
    assert.deepEqual(sequence, ['authorize', 'upload', 'authorize']);
    assert.equal(message.text, '');
    assert.deepEqual(message.attachment, { name: 'Акт.pdf', type: 'application/pdf', size: bytes.length });
    const request = fake.sent.find((frame) => frame.opcode === 64);
    assert.deepEqual(request.payload.message.attaches, [{ _type: 'FILE', fileId: String(id) }]);
    assert.equal(request.payload.message.cid, 101);
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('MAX retains a photo preview in the send acknowledgement without changing the file upload', async () => {
  const fileId = 9007199254740999n;
  const previewUrl = 'https://i.oneme.ru/i?r=sent-photo';
  const file = { name: 'Фото.png', type: 'image/png', bytes: Buffer.from('учебный файл') };
  const replies = new Map([[6, {}], [19, loginData()], [49, {}], [87, {
    info: [{ fileId, url: 'https://fu.oneme.ru/upload?fixture=1' }],
  }], [64, { message: { id: liveId, chatId, time: fixedTime, attaches: [
    { _type: 'PHOTO', baseUrl: '', url: previewUrl, photoToken: 'fixture-token-not-returned' },
  ] } }]]);
  const fake = fixture(replies, async (_url, uploaded) => {
    assert.deepEqual(uploaded, file);
    fake.socket.push({ cmd: 0, seq: 100, opcode: 136, payload: { fileId } });
  });
  const connection = await fake.connect({ saved });
  try {
    const message = await connection.sendMessage({ conversationId: String(chatId), attachment: file, clientId: 103 });
    assert.deepEqual(message.attachment, { name: file.name, type: file.type, size: file.bytes.length, kind: 'photo', previewUrl });
    assert.deepEqual(fake.sent.find(({ opcode }) => opcode === 64).payload.message.attaches, [{ _type: 'FILE', fileId: String(fileId) }]);
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('an oversized file or a mismatched upload destination is rejected before upload and message send', async () => {
  const fake = fixture(new Map([[6, {}], [19, loginData()], [49, {}], [87, {
    info: [{ fileId: 12, url: 'https://fu.oneme.ru@127.0.0.1/upload' }],
  }]]), () => assert.fail('Unexpected upload'));
  const connection = await fake.connect({ saved });
  try {
    const request = { conversationId: String(chatId), text: '', clientId: 102 };
    const attachment = { name: 'Акт.pdf', type: 'application/pdf' };
    await assert.rejects(connection.sendMessage({ ...request, attachment: { ...attachment, bytes: Buffer.alloc(8 * 1024 * 1024 + 1) } }),
      { code: 'MAX_ATTACHMENT_INVALID' });
    assert.ok(!fake.sent.some((frame) => frame.opcode === 87));
    await assert.rejects(connection.sendMessage({ ...request, attachment: { ...attachment, bytes: Buffer.from('pdf') } }),
      { code: 'MAX_UPLOAD_FAILED' });
    assert.ok(!fake.sent.some((frame) => frame.opcode === 64));
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('only direct contacts expose peer IDs and phones, and file-only messages carry safe attachment metadata', async () => {
  const data = loginData();
  data.contacts[0].phone = '+7 (999) 123-45-67';
  data.contacts.push({ id: 9, names: [{ firstName: 'Ещё один участник' }] });
  const direct = { ...data.chats[0], type: 'DIALOG' };
  data.chats = [direct, { ...direct, id: -13, type: 'GROUP' }, { ...direct, id: -14, type: 'CHANNEL' },
    { ...direct, id: -15, participants: { 8: fixedTime, 9: fixedTime } }];
  const incomingFile = {
    id: firstId, sender: 8, time: fixedTime,
    attaches: [{ _type: 'FILE', name: 'Акт.pdf', mimeType: 'application/pdf', size: 31, url: 'https://example.invalid/private' }],
  };
  const fake = fixture(new Map([[6, {}], [19, data], [49, (frame) => ({
    messages: frame.payload.chatId === String(chatId) ? [incomingFile] : [],
  })]]));
  const entries = [];
  const ready = Promise.withResolvers();
  const connection = await fake.connect({ saved, onConversation(entry) {
    entries.push(entry);
    if (entries.length === 4) ready.resolve();
  } });
  try {
    await ready.promise;
    const contact = entries.find((entry) => entry.id === String(chatId));
    assert.equal(contact.phone, '+79991234567');
    assert.equal(contact.externalPeerId, '8');
    assert.equal(contact.notificationName, 'Учебный клиент');
    assert.deepEqual(contact.messages[0], {
      id: String(firstId), text: '', direction: 'incoming', createdAt: new Date(fixedTime).toISOString(),
      attachment: { name: 'Акт.pdf', type: 'application/pdf', size: 31 },
    });
    assert.equal(entries.find((entry) => entry.id === '-13').phone, null);
    assert.equal(entries.find((entry) => entry.id === '-13').externalPeerId, null);
    assert.equal(entries.find((entry) => entry.id === '-13').notificationName, null);
    assert.equal(entries.find((entry) => entry.id === '-14').externalPeerId, null);
    assert.equal(entries.find((entry) => entry.id === '-15').externalPeerId, null);
    assert.equal(entries.find((entry) => entry.id === '-14').canSend, false);
    await assert.rejects(connection.sendMessage({ conversationId: '-14', text: 'Учебный ответ', clientId: 103 }),
      { code: 'MAX_CONVERSATION_UNKNOWN' });
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('a direct notice uses the verified incoming sender and never the outgoing account name', async () => {
  const data = loginData();
  data.contacts = [];
  data.chats[0].type = 'DIALOG';
  data.chats[0].lastMessage = { id: firstId, sender: { id: accountId, firstName: 'Имя владельца' },
    time: fixedTime, text: 'Исходящее сообщение' };
  const fake = fixture(new Map([[6, {}], [19, data], [32, { contacts: [] }], [49, {}]]));
  const initial = Promise.withResolvers();
  const update = Promise.withResolvers();
  const connection = await fake.connect({ saved, onConversation(entry, incomingEventId) {
    (incomingEventId ? update : initial).resolve(entry);
  } });
  try {
    const first = await initial.promise;
    assert.equal(first.name, 'Чат ' + chatId);
    assert.equal(first.notificationName, undefined);
    fake.socket.push({ cmd: 0, seq: 77, opcode: 128, payload: { chatId,
      message: { id: liveId, senderId: 8, sender: { firstName: 'Клиент', lastName: 'Учебный' },
        text: 'Входящее сообщение', time: fixedTime + 1_000 } } });
    assert.equal((await update.promise).notificationName, 'Клиент Учебный');
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('a contact details refresh without a visible number clears the local number explicitly', async () => {
  const data = loginData();
  data.chats[0].type = 'DIALOG';
  const fake = fixture(new Map([[6, {}], [19, data], [32, { contacts: data.contacts }], [49, {}]]));
  const first = Promise.withResolvers();
  const connection = await fake.connect({ saved, onConversation: first.resolve });
  try {
    const conversation = await first.promise;
    assert.equal(conversation.phone, null);
    assert.equal(conversation.externalPeerId, '8');
    assert.deepEqual(fake.sent.find((frame) => frame.opcode === 32).payload.contactIds, [8]);
  } finally {
    fake.socket.terminate();
    await connection.closed;
  }
});

test('losing the connection during upload aborts the upload without dispatching a message', async () => {
  const fake = fixture(new Map([[6, {}], [19, loginData()], [49, {}], [87, {
    info: [{ fileId: 12, url: 'https://fu.oneme.ru/upload' }],
  }]]), (_url, _file, signal) => {
    fake.socket.terminate();
    assert.equal(signal.aborted, true);
  });
  const connection = await fake.connect({ saved });
  await assert.rejects(connection.sendMessage({
    conversationId: String(chatId), clientId: 105,
    attachment: { name: 'Файл', type: 'application/octet-stream', bytes: Buffer.from('тест') },
  }), { code: 'MAX_UPLOAD_FAILED' });
  assert.ok(!fake.sent.some((frame) => frame.opcode === 64));
  await connection.closed;
});
