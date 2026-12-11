import { randomUUID } from 'node:crypto';
import { RequestError, optionalText, requireText } from './orders.mjs';

const endpoint = 'https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party';
const kinds = ['customer', 'supplier'];
const innPattern = /^(?:\d{10}|\d{12})$/;
const kppPattern = /^\d{4}[\dA-Z]{2}\d{3}$/;
const ogrnPattern = /^(?:\d{13}|\d{15})$/;

function identifier(value, title, length, pattern, error) {
  const text = optionalText(value, title, length).toUpperCase();
  if (text && !pattern.test(text)) throw new RequestError(400, error);
  return text;
}

function asParty(row) {
  if (!row) return null;
  const { kindsJson, ...party } = row;
  return { ...party, kinds: JSON.parse(kindsJson) };
}

function providerParty({ value, data }, inn) {
  if (!data || data.inn !== inn) return null;
  const name = [data.name?.full_with_opf, data.name?.short_with_opf, value]
    .find((part) => typeof part === 'string' && part.trim() && part.trim().length <= 320)?.trim();
  if (!name) return null;
  const phone = Array.isArray(data.phones) ? data.phones.find((entry) => typeof entry?.value === 'string')?.value : '';
  const kpp = String(data.kpp ?? '');
  const ogrn = String(data.ogrn ?? '');
  return {
    id: '', name, inn, kpp: kppPattern.test(kpp) ? kpp : '', ogrn: ogrnPattern.test(ogrn) ? ogrn : '',
    address: String(data.address?.unrestricted_value ?? data.address?.value ?? '').trim().slice(0, 500),
    phone: (phone ?? '').trim().slice(0, 48),
    kinds: ['customer'],
  };
}

export function createOrganizations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      inn TEXT NOT NULL,
      kpp TEXT NOT NULL,
      ogrn TEXT NOT NULL,
      address TEXT NOT NULL,
      phone TEXT NOT NULL,
      kindsJson TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS service_organizations_tax_details
      ON service_organizations (inn, kpp) WHERE inn <> '';
  `);
  const all = db.prepare('SELECT * FROM service_organizations ORDER BY name COLLATE NOCASE, id');
  const byId = db.prepare('SELECT * FROM service_organizations WHERE id = ?');
  const byInn = db.prepare("SELECT * FROM service_organizations WHERE inn = ? AND inn <> '' ORDER BY kpp");
  const duplicate = db.prepare("SELECT 1 FROM service_organizations WHERE inn = ? AND inn <> '' AND kpp = ? AND id <> ?");
  const remove = db.prepare('DELETE FROM service_organizations WHERE id = ?');
  const save = db.prepare(`
    INSERT INTO service_organizations (id, name, inn, kpp, ogrn, address, phone, kindsJson)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, inn = excluded.inn, kpp = excluded.kpp,
      ogrn = excluded.ogrn, address = excluded.address, phone = excluded.phone, kindsJson = excluded.kindsJson
  `);

  function saveParty(input, id) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RequestError(400, 'Заполните карточку организации.');
    const previous = id ? asParty(byId.get(id)) : null;
    if (id && !previous) throw new RequestError(404, 'Организация не найдена.');
    const fields = { ...previous, ...input };
    const name = requireText(fields.name, 'название организации', 320);
    const inn = identifier(fields.inn, 'ИНН', 12, innPattern, 'ИНН должен содержать 10 или 12 цифр.');
    const kpp = identifier(fields.kpp, 'КПП', 9, kppPattern, 'Проверьте КПП из 9 знаков.');
    const ogrn = identifier(fields.ogrn, 'ОГРН / ОГРНИП', 15, ogrnPattern, 'ОГРН должен содержать 13 или 15 цифр.');
    const address = optionalText(fields.address, 'адрес организации', 500);
    const phone = optionalText(fields.phone, 'телефон организации', 48);
    const requested = fields.kinds ?? ['customer'];
    if (!Array.isArray(requested) || !requested.length || requested.some((kind) => !kinds.includes(kind))) {
      throw new RequestError(400, 'Укажите, является организация клиентом, поставщиком или выполняет обе роли.');
    }
    if (inn && duplicate.get(inn, kpp, id ?? '')) throw new RequestError(409, 'В справочнике уже есть организация с таким ИНН и КПП.');
    const party = { id: id || randomUUID(), name, inn, kpp, ogrn, address, phone, kinds: kinds.filter((kind) => requested.includes(kind)) };
    save.run(party.id, name, inn, kpp, ogrn, address, phone, JSON.stringify(party.kinds));
    return party;
  }

  let references;
  function deleteParty(id) {
    if (!byId.get(id)) throw new RequestError(404, 'Организация не найдена.');
    references ??= db.prepare(`
      SELECT 'client' AS source FROM service_client_profiles WHERE json_extract(document, '$.organizationId') = :id
      UNION ALL SELECT 'draft' FROM service_order_drafts, json_tree(service_order_drafts.form) AS entry
        WHERE deleted_at IS NULL AND entry.key IN ('organizationId', 'supplierId') AND entry.atom = :id
      UNION ALL SELECT 'order' FROM orders, json_tree(orders.document) AS entry
        WHERE entry.atom = :id AND (entry.key IN ('organizationId', 'supplierId') OR entry.fullkey = '$.clientOrganization.id')
      UNION ALL SELECT 'order' FROM service_deleted_orders, json_tree(service_deleted_orders.document) AS entry
        WHERE entry.atom = :id AND (entry.key IN ('organizationId', 'supplierId') OR entry.fullkey = '$.clientOrganization.id')
      UNION ALL SELECT 'stock' FROM stock_movements WHERE supplier_id = :id
      UNION ALL SELECT 'stock' FROM service_procurement_log WHERE supplier_id = :id LIMIT 1
    `);
    const usage = references.get({ id });
    if (usage) {
      const message = {
        client: 'Сначала отвяжите автомобили в карточке организации.',
        draft: 'Сначала уберите организацию из черновиков заказов.',
        order: 'Организация указана в заказах. Её карточка нужна для истории.',
        stock: 'Организация указана в поставках или закупках. Её карточка нужна для истории.',
      }[usage.source];
      throw new RequestError(409, message, 'ORGANIZATION_IN_USE');
    }
    remove.run(id);
    return { id };
  }

  async function lookup(query, limitExternalLookup) {
    const inn = requireText(query, 'ИНН', 12);
    if (!innPattern.test(inn)) throw new RequestError(400, 'ИНН должен содержать 10 или 12 цифр.');
    const local = byInn.all(inn).map(asParty);
    if (local.length) return local;

    const token = process.env.CRM_DADATA_TOKEN?.trim();
    if (!token) {
      throw new RequestError(503, 'Внешний поиск по ИНН не подключён. Реквизиты можно заполнить вручную.', 'ORGANIZATION_LOOKUP_UNAVAILABLE');
    }
    limitExternalLookup?.();
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Token ${token}` },
        body: JSON.stringify({ query: inn, count: 10 }),
        signal: AbortSignal.timeout(6500),
        redirect: 'error',
      });
      if (!response.ok) throw new Error('Lookup failed');
      const { suggestions } = await response.json();
      if (!Array.isArray(suggestions)) throw new Error('Unexpected lookup response');
      const unique = new Map();
      for (const suggestion of suggestions) {
        const party = suggestion && providerParty(suggestion, inn);
        if (party && !unique.has(party.kpp)) unique.set(party.kpp, party);
      }
      return [...unique.values()];
    } catch {
      throw new RequestError(502, 'Поиск по ИНН временно недоступен. Заполните реквизиты вручную или повторите поиск.', 'ORGANIZATION_LOOKUP_FAILED');
    }
  }

  return { getState: () => all.all().map(asParty), getParty: (id) => id ? asParty(byId.get(id)) : null, saveParty, deleteParty, lookup };
}
