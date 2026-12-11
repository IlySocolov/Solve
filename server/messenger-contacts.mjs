import { RequestError } from './orders.mjs';

const maxTagLength = 40;
const maxTagsPerContact = 12;
const providerPattern = /^[a-z][a-z0-9_-]{0,31}$/;
const controlCharacters = /\p{Cc}/u;

function reference(value) {
  const { provider, contactKey, threadKey } = value ?? {};
  const validKey = (key) => typeof key === 'string' && key.length <= 512 && key.trim() && !controlCharacters.test(key);
  if (typeof provider !== 'string' || !providerPattern.test(provider) || !validKey(contactKey) || !validKey(threadKey)) {
    throw new RequestError(400, 'Не удалось определить контакт мессенджера.');
  }
  return { provider, contactKey, threadKey };
}

function normalizedText(value) {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

function tagValues(value) {
  if (typeof value !== 'string' || value.length > 512) {
    throw new RequestError(400, 'Введите тег длиной до 40 символов.');
  }
  const label = normalizedText(value);
  if (!label || Array.from(label).length > maxTagLength || controlCharacters.test(label)) {
    throw new RequestError(400, 'Введите тег длиной до 40 символов.');
  }
  return { label, key: label.toLowerCase() };
}

function sanitizedProfileUrl(value) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > 512 || /[\s\\\p{Cc}]/u.test(value)) return null;
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || !url.hostname || url.username || url.password || url.port) return null;
  url.search = '';
  url.hash = '';
  return Buffer.byteLength(url.href) <= 512 ? url.href : null;
}

function contactSummary(summary) {
  const name = typeof summary?.name === 'string'
    ? Array.from(normalizedText(summary.name.slice(0, 1000).replace(/\p{Cc}/gu, ' '))).slice(0, 120).join('')
    : '';
  const instant = typeof summary?.updatedAt === 'string' && summary.updatedAt.length <= 80
    ? Date.parse(summary.updatedAt) : NaN;
  return {
    name,
    updatedAt: Number.isFinite(instant) ? new Date(instant).toISOString() : null,
    profileUrl: sanitizedProfileUrl(summary?.profileUrl),
  };
}

export function createMessengerContacts(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_messenger_tag_contacts (
      provider TEXT NOT NULL,
      contact_key TEXT NOT NULL,
      thread_key TEXT NOT NULL,
      name TEXT NOT NULL,
      name_search TEXT NOT NULL,
      updated_at TEXT,
      profile_url TEXT,
      PRIMARY KEY (provider, contact_key)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS service_messenger_contact_tags (
      provider TEXT NOT NULL,
      contact_key TEXT NOT NULL,
      tag_key TEXT NOT NULL,
      label TEXT NOT NULL,
      PRIMARY KEY (provider, contact_key, tag_key),
      FOREIGN KEY (provider, contact_key) REFERENCES service_messenger_tag_contacts (provider, contact_key) ON DELETE CASCADE
    ) WITHOUT ROWID;

    CREATE INDEX IF NOT EXISTS service_messenger_tag_contacts_latest
      ON service_messenger_tag_contacts (updated_at DESC, provider, contact_key);
  `);

  const readTags = db.prepare(`
    SELECT tag_key AS key, label
    FROM service_messenger_contact_tags
    WHERE provider = ? AND contact_key = ?
    ORDER BY tag_key
  `);
  const storeContact = db.prepare(`
    INSERT INTO service_messenger_tag_contacts (provider, contact_key, thread_key, name, name_search, updated_at, profile_url)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (provider, contact_key) DO UPDATE SET
      thread_key = excluded.thread_key, name = excluded.name, name_search = excluded.name_search,
      updated_at = excluded.updated_at, profile_url = excluded.profile_url
  `);
  const deleteContact = db.prepare('DELETE FROM service_messenger_tag_contacts WHERE provider = ? AND contact_key = ?');
  const storeTag = db.prepare(`
    INSERT INTO service_messenger_contact_tags (provider, contact_key, tag_key, label) VALUES (?, ?, ?, ?)
  `);
  const deleteTag = db.prepare(`
    DELETE FROM service_messenger_contact_tags WHERE provider = ? AND contact_key = ? AND tag_key = ?
  `);
  const searchContacts = db.prepare(`
    SELECT c.provider, c.contact_key AS contactKey, c.thread_key AS threadKey,
      c.name, c.updated_at AS updatedAt, c.profile_url AS profileUrl
    FROM service_messenger_tag_contacts c
    WHERE ? = '' OR instr(c.name_search, ?) > 0 OR EXISTS (
      SELECT 1 FROM service_messenger_contact_tags t
      WHERE t.provider = c.provider AND t.contact_key = c.contact_key AND instr(t.tag_key, ?) > 0
    )
    ORDER BY c.updated_at DESC, c.provider, c.contact_key
    LIMIT 50
  `);

  function tagsFor(ref) {
    const { provider, contactKey } = reference(ref);
    return readTags.all(provider, contactKey).map(({ label }) => label);
  }

  function changeTags(ref, change, summary) {
    const { provider, contactKey, threadKey } = reference(ref);
    const action = change?.action;
    if (action !== 'add' && action !== 'remove') {
      throw new RequestError(400, 'Укажите действие с тегом.');
    }
    const { label, key } = tagValues(change.tag);
    const { name, updatedAt, profileUrl } = contactSummary(summary);

    db.exec('SAVEPOINT messenger_contact_tags');
    try {
      if (action === 'add') {
        storeContact.run(provider, contactKey, threadKey, name, name.toLowerCase(), updatedAt, profileUrl);
        const existing = readTags.all(provider, contactKey);
        if (!existing.some((tag) => tag.key === key)) {
          if (existing.length >= maxTagsPerContact) {
            throw new RequestError(409, 'У контакта может быть не больше 12 тегов.', 'MESSENGER_TAG_LIMIT');
          }
          storeTag.run(provider, contactKey, key, label);
        }
      } else if (deleteTag.run(provider, contactKey, key).changes) {
        if (readTags.all(provider, contactKey).length) {
          storeContact.run(provider, contactKey, threadKey, name, name.toLowerCase(), updatedAt, profileUrl);
        } else {
          deleteContact.run(provider, contactKey);
        }
      }

      const tags = readTags.all(provider, contactKey).map((tag) => tag.label);
      db.exec('RELEASE messenger_contact_tags');
      return tags;
    } catch (error) {
      db.exec('ROLLBACK TO messenger_contact_tags; RELEASE messenger_contact_tags');
      throw error;
    }
  }

  function findTagged(search = '') {
    if (typeof search !== 'string' || search.length > 512) {
      throw new RequestError(400, 'Проверьте поисковый запрос.');
    }
    const query = normalizedText(search).toLowerCase();
    return searchContacts.all(query, query, query).map(({ provider, contactKey, threadKey, name, updatedAt, profileUrl }) => ({
      ref: { provider, contactKey, threadKey },
      summary: { name, updatedAt, ...(profileUrl ? { profileUrl } : {}) },
      tags: readTags.all(provider, contactKey).map(({ label }) => label),
    }));
  }

  return { tagsFor, changeTags, findTagged };
}
