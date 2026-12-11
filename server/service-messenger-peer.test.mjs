import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createServiceMessenger, maxAccountConnectionId, normalizeMaxConversation } from './service-messenger.mjs';

const account = { id: '100', name: 'Учебный профиль MAX' };
const defaults = { id: '-120', name: 'Учебный клиент', messages: [] };

test('MAX projects only its branch’s confirmed peer ID and clears it on a non-direct update', (t) => {
  const firstDb = new DatabaseSync(':memory:');
  const secondDb = new DatabaseSync(':memory:');
  t.after(() => { firstDb.close(); secondDb.close(); });
  const first = createServiceMessenger(firstDb);
  const second = createServiceMessenger(secondDb);
  first.connectMaxAccount(account);
  second.connectMaxAccount(account);

  const sync = (messenger, fields = {}) => messenger.ingestMaxConversation(account.id,
    normalizeMaxConversation({ ...defaults, ...fields }));
  const [readFirst, readSecond] = [first, second].map((messenger) => () => messenger.inbox().conversations[0]);
  sync(first, { externalPeerId: '18446744073709551615', phone: '+79991234567', profileUrl: 'https://max.ru/u/example' });
  sync(second, { externalPeerId: '201' });
  assert.equal(readFirst().externalPeerId, '18446744073709551615');
  assert.equal(readFirst().phone, '+79991234567');
  assert.equal(readFirst().profileUrl, undefined);
  assert.equal(readSecond().externalPeerId, '201');
  assert.deepEqual(first.getContactConversation(readFirst().id), readFirst());
  assert.equal(first.getContactConversation('unknown'), null);

  sync(first);
  sync(first, { externalPeerId: '18446744073709551616' });
  sync(first, { externalPeerId: 'javascript:example' });
  assert.equal(readFirst().externalPeerId, '18446744073709551615');

  sync(first, { externalPeerId: null });
  assert.equal(readFirst().externalPeerId, undefined);
  assert.equal(readSecond().externalPeerId, '201');

  const id = readFirst().id;
  first.disconnectMaxAccount(account.id);
  assert.equal(first.getContactConversation(id), null);
  assert.equal(second.getContactConversation(id).externalPeerId, '201');
});

test('a contact looked up directly uses the inbox’s active MAX account and read-only reply rules', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const messenger = createServiceMessenger(db);
  messenger.connectMaxAccount(account);
  messenger.ingestMaxConversation(account.id, normalizeMaxConversation({ ...defaults, canSend: true }));
  const [{ id }] = messenger.inbox().conversations;

  assert.equal(messenger.getContactConversation(id).canSend, undefined);
  assert.equal(messenger.getContactConversation(id).sendAvailability, 'reconnecting');
  messenger.setMaxSendAvailable('other-account');
  assert.equal(messenger.getContactConversation(id).canSend, undefined);
  messenger.setMaxSendAvailable(account.id);
  assert.equal(messenger.getContactConversation(id).canSend, true);
  assert.equal(messenger.getContactConversation(id).sendAvailability, 'ready');
  assert.deepEqual(messenger.getContactConversation(id), messenger.inbox().conversations[0]);
  messenger.setMaxSendUnavailable(account.id);
  assert.equal(messenger.getContactConversation(id).canSend, undefined);
  assert.equal(messenger.getContactConversation(id).sendAvailability, 'unavailable');
  const readOnly = { readOnly: true };
  assert.equal(messenger.getContactConversation(id, readOnly).canSend, undefined);
  assert.equal(messenger.getContactConversation(id, readOnly).sendAvailability, 'read_only');
  assert.deepEqual(messenger.getContactConversation(id, readOnly), messenger.inbox(readOnly).conversations[0]);
  messenger.ingestMaxConversation(account.id, normalizeMaxConversation({ ...defaults, canSend: false }));
  assert.equal(messenger.getContactConversation(id).canSend, undefined);
  assert.equal(messenger.getContactConversation(id).sendAvailability, 'read_only');
});

test('MAX keeps conversations and availability separate for multiple accounts in one branch', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const messenger = createServiceMessenger(db);
  const second = { id: '101', name: 'Второй рабочий профиль' };
  for (const profile of [account, second]) {
    messenger.connectMaxAccount(profile);
    messenger.setMaxSendAvailable(profile.id);
    messenger.ingestMaxConversation(profile.id, normalizeMaxConversation({ ...defaults, canSend: true }));
  }
  const inbox = messenger.inbox();
  assert.equal(inbox.connections.length, 2);
  const firstChat = inbox.conversations.find(chat => chat.connectionId === maxAccountConnectionId(account.id));
  const secondChat = inbox.conversations.find(chat => chat.connectionId === maxAccountConnectionId(second.id));
  assert.notEqual(firstChat.id, secondChat.id);
  assert.equal(firstChat.canSend, true);
  assert.equal(secondChat.canSend, true);
  assert.equal(messenger.maxSendTarget(account.id, secondChat.id), null);
  assert.equal(messenger.maxSendTarget(second.id, secondChat.id), defaults.id);
  messenger.setMaxSendAvailable(account.id, false);
  assert.equal(messenger.getContactConversation(firstChat.id).canSend, undefined);
  assert.equal(messenger.getContactConversation(firstChat.id).sendAvailability, 'reconnecting');
  assert.equal(messenger.getContactConversation(secondChat.id).canSend, true);
  assert.equal(messenger.getContactConversation(secondChat.id).sendAvailability, 'ready');
  messenger.disconnectMaxAccount(account.id);
  assert.equal(messenger.getContactConversation(firstChat.id), null);
  assert.equal(messenger.getContactConversation(secondChat.id).canSend, true);
  messenger.connectMaxAccount(account);
  assert.equal(messenger.getContactConversation(firstChat.id).id, firstChat.id);
});
