import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createServiceMessenger, normalizeMaxConversation } from './service-messenger.mjs';

const account = { id: '12', name: 'Учебный профиль MAX' };
const at = (second) => new Date(Date.UTC(2026, 11, 6, 8, 0, second)).toISOString();
const message = (id, text, second, direction = 'incoming') => ({ id, text, direction, createdAt: at(second) });

test('notification preview uses only the user’s latest unread incoming notice, with its verified name', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const messenger = createServiceMessenger(db);
  messenger.connectMaxAccount(account);
  const sync = (fields, event) => messenger.ingestMaxConversation(account.id,
    normalizeMaxConversation({ id: '-44', name: 'Чат -44', ...fields }), { incomingEventId: event });
  const item = (userId) => messenger.inbox({ userId }).conversations.find(({ name }) => name !== 'Пустой чат');
  const notifyUser = db.prepare(`INSERT INTO service_messenger_recipient_notices (recipient_id, message_seq)
    SELECT ?, seq FROM service_messenger_messages WHERE id = ?`);

  sync({ name: 'Учебный Клиент', notificationName: 'Учебный\n Клиент', externalPeerId: '44',
    messages: [message('initial', 'Здравствуйте!\nКак записаться?', 0)] }, 'initial');
  sync({ messages: [message('only-owner', 'Личное уведомление владельцу', 1)] });
  notifyUser.run('owner', 'only-owner');
  sync({ messages: [message('reply', 'Последний исходящий ответ', 2, 'outgoing')] });
  notifyUser.run('owner', 'reply');

  const owner = item('owner');
  const manager = item('manager');
  assert.equal(owner.notificationPreview, 'Личное уведомление владельцу');
  assert.equal(owner.notificationUnread, 2);
  assert.ok(owner.notificationCursor > manager.notificationCursor);
  assert.equal(manager.notificationPreview, 'Здравствуйте! Как записаться?');
  assert.equal(manager.notificationUnread, 1);
  assert.equal(manager.notificationName, 'Учебный Клиент');
  assert.equal(manager.name, 'Учебный Клиент');
  assert.equal(manager.preview, 'Последний исходящий ответ');
  assert.equal(manager.lastMessageAt, at(2));
  assert.equal(messenger.getContactConversation(manager.id).lastMessageAt, at(2));
  assert.equal(item().notificationPreview, undefined);

  messenger.markRead(owner.id, 'only-owner', 'owner');
  assert.equal(item('owner').notificationPreview, '');
  assert.equal(item('owner').notificationCursor, null);
  assert.equal(item('manager').notificationPreview, '');
  assert.equal(item('manager').notificationUnread, 0);

  sync({ messages: [{ ...message('attachment', ' \n ', 3),
    attachment: { name: 'Акт.pdf', type: 'application/pdf', size: 31 } }] }, 'attachment');
  assert.equal(item('owner').notificationPreview, 'Акт.pdf');
  assert.equal(item('manager').notificationPreview, 'Акт.pdf');
  assert.equal(item('owner').lastMessageAt, at(3));
  sync({ externalPeerId: '45' });
  assert.equal(item('owner').notificationName, undefined);
  assert.equal(item('owner').name, 'Чат -44');

  sync({ id: '-45', name: 'Пустой чат' });
  const empty = messenger.inbox().conversations.find(({ name }) => name === 'Пустой чат');
  assert.equal(empty.lastMessageAt, undefined);
  assert.equal(messenger.getContactConversation(empty.id).lastMessageAt, undefined);
});

test('MAX photo notifications carry an inline preview and video hydration updates only the thread', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const messenger = createServiceMessenger(db);
  messenger.connectMaxAccount(account);
  const ingest = (entry, incomingEventId) => messenger.ingestMaxConversation(account.id,
    normalizeMaxConversation({ id: '-44', name: 'Учебный чат', messages: [entry] }), { incomingEventId });
  const conversation = () => messenger.inbox({ userId: 'owner' }).conversations[0];
  const photo = { ...message('photo', '', 0), attachment: {
    name: 'Фото', type: 'image/jpeg', size: 0, kind: 'photo', previewUrl: 'https://i.oneme.ru/i?r=photo-fixture',
  } };
  ingest(photo, 'photo');
  assert.deepEqual(conversation().notificationAttachment, photo.attachment);
  assert.equal(conversation().notificationPreview, 'Фото');
  const previewRevision = conversation().mediaRevision;
  assert.ok(previewRevision > 0);

  const video = { ...message('video', '', 1), attachment: {
    name: 'Видео', type: 'video/mp4', size: 0, kind: 'video', previewUrl: 'https://pimg.mycdn.me/getImage?fixture=poster',
  } };
  ingest(video, 'video');
  const videoRevision = conversation().mediaRevision;
  assert.ok(videoRevision > previewRevision);
  assert.deepEqual(conversation().notificationAttachment, video.attachment);
  assert.equal(conversation().notificationPreview, 'Видео');

  const nextStream = 'https://maxvd438.okcdn.ru/?expires=4070908800000&fixture=video';
  const expiredStream = 'https://maxvd438.okcdn.ru/?expires=1600000000000';
  for (const streamUrl of [expiredStream, 'https://maxvd438.okcdn.ru.evil.example/video.mp4', nextStream, nextStream]) {
    ingest({ ...video, attachment: { ...video.attachment, streamUrl, token: 'provider-token-must-stay-private' } });
  }
  const chat = conversation();
  const messages = messenger.messages(chat.id).messages;
  assert.equal(chat.mediaRevision, videoRevision + 1);
  assert.equal(chat.notificationUnread, 2);
  assert.deepEqual(chat.notificationAttachment, video.attachment);
  assert.deepEqual(messages.map(({ attachment }) => attachment), [photo.attachment, { ...video.attachment, streamUrl: nextStream }]);
});
