import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createMessengerContacts } from './messenger-contacts.mjs';

const ref = { provider: 'avito', contactKey: 'peer-1', threadKey: 'old-thread' };
const summary = { name: '  Анна   Волкова  ', updatedAt: '2026-12-06T14:00:00+03:00', messages: ['Лишние данные'] };

function createBranch(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, contacts: createMessengerContacts(db) };
}

test('tags follow the provider contact across threads and stay local to the branch', (t) => {
  const { contacts } = createBranch(t);
  const otherBranch = createBranch(t).contacts;
  const otherProvider = { ...ref, provider: 'telegram' };
  const nextThread = { ...ref, threadKey: 'new-thread' };

  assert.deepEqual(contacts.changeTags(ref, { action: 'add', tag: '  Постоянный\u00a0  ＶＩＰ ' }, summary), ['Постоянный VIP']);
  assert.deepEqual(contacts.changeTags(nextThread, { action: 'add', tag: 'постоянный vip' }, summary), ['Постоянный VIP']);
  assert.deepEqual(contacts.tagsFor(ref), ['Постоянный VIP']);
  assert.deepEqual(contacts.tagsFor(nextThread), ['Постоянный VIP']);
  assert.deepEqual(contacts.tagsFor(otherProvider), []);
  assert.deepEqual(otherBranch.tagsFor(ref), []);

  const tagged = [{ ref: nextThread, summary: { name: 'Анна Волкова', updatedAt: '2026-12-06T11:00:00.000Z' }, tags: ['Постоянный VIP'] }];
  assert.deepEqual(contacts.findTagged(' Ｖｉｐ '), tagged);
  assert.deepEqual(contacts.findTagged('АННА ВОЛ'), tagged);
  assert.deepEqual(contacts.findTagged('Лишние данные'), []);
  assert.deepEqual(otherBranch.findTagged('vip'), []);
  assert.deepEqual(contacts.changeTags(otherProvider, { action: 'add', tag: 'Другой канал' }, summary), ['Другой канал']);
  assert.deepEqual(contacts.findTagged(''), [...tagged, { ...tagged[0], ref: otherProvider, tags: ['Другой канал'] }]);
  assert.deepEqual(contacts.changeTags(ref, { action: 'remove', tag: 'Постоянный vip' }, summary), []);
  assert.deepEqual(contacts.changeTags(ref, { action: 'remove', tag: 'Постоянный vip' }, summary), []);
  assert.deepEqual(contacts.findTagged('vip'), []);
  assert.deepEqual(contacts.tagsFor(otherProvider), ['Другой канал']);
});

test('invalid input and a thirteenth tag have no effect on existing records', (t) => {
  const { contacts } = createBranch(t);
  const fortyEmoji = '🚘'.repeat(40);
  for (let index = 1; index <= 11; index += 1) {
    contacts.changeTags(ref, { action: 'add', tag: `Тег ${index}` }, summary);
  }
  contacts.changeTags(ref, { action: 'add', tag: fortyEmoji }, summary);
  const before = contacts.findTagged();
  assert.equal(contacts.changeTags(ref, { action: 'add', tag: 'тег 1' }, summary).length, 12);
  assert.throws(() => contacts.changeTags(
    { ...ref, threadKey: 'failed-update' }, { action: 'add', tag: 'Тег 12' }, { ...summary, name: 'Изменённое имя' },
  ), { status: 409, code: 'MESSENGER_TAG_LIMIT' });
  assert.throws(() => contacts.changeTags(ref, { action: 'add', tag: fortyEmoji + '🚘' }, summary), { status: 400 });
  assert.throws(() => contacts.changeTags(ref, { action: 'add', tag: ' \t ' }, summary), { status: 400 });
  assert.throws(() => contacts.changeTags(ref, { action: 'unknown', tag: 'Тег 12' }, summary), { status: 400 });
  assert.throws(() => contacts.tagsFor({ ...ref, contactKey: 'a'.repeat(513) }), { status: 400 });
  assert.throws(() => contacts.findTagged({ tag: 'VIP' }), { status: 400 });
  assert.deepEqual(contacts.findTagged(), before);
});

test('search treats punctuation literally and caps the cached list', (t) => {
  const { contacts } = createBranch(t);
  for (let index = 0; index < 56; index += 1) {
    contacts.changeTags({ ...ref, contactKey: `peer-${index}` }, { action: 'add', tag: `Тег ${index}` }, summary);
  }
  contacts.changeTags(ref, { action: 'add', tag: 'Скидка 5%' }, summary);
  assert.equal(contacts.findTagged().length, 50);
  assert.deepEqual(contacts.findTagged('%').map(({ tags }) => tags), [['Скидка 5%', 'Тег 1']]);
  assert.deepEqual(contacts.findTagged('_'), []);
});

test('cached profile URLs retain only safe HTTPS URL components', (t) => {
  const { contacts } = createBranch(t);
  const change = { action: 'add', tag: 'С действующим профилем' };
  contacts.changeTags(ref, change, { ...summary, profileUrl: 'https://www.avito.ru/user/sample/profile?ref=tracker#preview' });
  assert.equal(contacts.findTagged()[0].summary.profileUrl, 'https://www.avito.ru/user/sample/profile');

  for (const profileUrl of ['http://www.avito.ru/user/sample', 'https://user:pass@www.avito.ru/user/sample',
    'https://www.avito.ru:8443/user/sample', 'https://www.avito.ru\\profile']) {
    contacts.changeTags(ref, change, { ...summary, profileUrl });
    assert.equal(contacts.findTagged()[0].summary.profileUrl, undefined);
  }
});
