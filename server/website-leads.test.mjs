import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { RequestError } from './orders.mjs';
import { createWebsiteLeads, websiteLeadConsentVersion, websiteLeadFormRoute, websiteLeadWebhookRoute } from './website-leads.mjs';

const scope = { tenantId: 'company', branchId: 'first' };
const second = { tenantId: 'company', branchId: 'second' };
const formKey = ({ formPath }) => websiteLeadFormRoute.exec(formPath)[1];

function submission(overrides = {}) {
  return { requestId: randomUUID(), name: 'Тестовый клиент', phone: '8 (900) 000-00-01',
    message: 'Хочу записаться', consentVersion: websiteLeadConsentVersion, ...overrides };
}

test('public form broadcasts and synchronizes the first read within its branch', () => {
  const db = new DatabaseSync(':memory:');
  let enabled = true;
  let changes = 0;
  const leads = createWebsiteLeads(db, { onChange: () => { changes += 1; } });
  const firstForm = formKey(leads.saveSettings(scope, { sourceName: 'Первый сайт' }));
  leads.saveSettings(second, { sourceName: 'Второй сайт' });
  const getAccess = (selected) => {
    assert.deepEqual(selected, scope);
    if (!enabled) throw new RequestError(403, 'Форма недоступна.', 'BRANCH_PLUGIN_DISABLED');
  };
  const post = input => leads.submit({ formKey: firstForm, input, getAccess });
  const initial = submission({ tenantId: 'arbitrary', branchId: 'second', recipientId: 'other', status: 'closed' });
  assert.deepEqual(post(initial), { accepted: true });
  const [record] = leads.list(scope).leads;
  assert.equal(record.phone, '+79000000001');
  assert.equal(record.sourceName, 'Первый сайт');
  assert.equal(record.status, 'new');
  assert.deepEqual(leads.list(second).leads, []);
  assert.deepEqual(leads.notices(second, 'receiver'), []);
  const [notice] = leads.notices(scope, 'receiver');
  assert.equal(notice.leadId, record.id);
  assert.deepEqual(leads.notices(scope, 'other'), [notice]);
  leads.markNoticesRead(second, 'other', [notice.id]);
  assert.equal(leads.notices(scope, 'other')[0].readAt, null);
  const firstRead = '2026-12-11T13:00:00.000Z';
  leads.markNoticesRead(scope, 'other', [notice.id], firstRead);
  assert.equal(leads.notices(scope, 'other')[0].readAt, firstRead);
  assert.equal(leads.notices(scope, 'receiver')[0].readAt, firstRead);
  assert.equal(leads.notices(scope, 'new-staff-account')[0].readAt, firstRead);
  leads.markNoticesRead(scope, 'receiver', [notice.id], '2026-12-11T13:02:00.000Z');
  assert.equal(leads.notices(scope, 'receiver')[0].readAt, firstRead);

  enabled = false;
  assert.deepEqual(post(initial), { accepted: true });
  assert.throws(() => post(submission()), { code: 'BRANCH_PLUGIN_DISABLED' });
  assert.throws(() => post({ ...initial, message: 'Другое сообщение' }), { status: 409 });
  assert.throws(() => leads.get(second, record.id), { status: 404 });
  const handled = leads.update(scope, record.id, { status: 'in_progress', expectedVersion: 1 }, 'operator');
  assert.equal(handled.status, 'in_progress');
  assert.throws(() => leads.update(scope, record.id, { status: 'closed', closeReason: 'Записан', expectedVersion: 1 }, 'operator'), { status: 409 });
  const closed = leads.update(scope, record.id, { status: 'closed', closeReason: 'Записан', expectedVersion: 2 }, 'operator');
  assert.equal(closed.closeReason, 'Записан');
  assert.equal(changes, 3);
  db.close();
});

test('form rotation preserves accepted retries, enforces consent and separates test notifications', () => {
  const db = new DatabaseSync(':memory:');
  const leads = createWebsiteLeads(db);
  const first = formKey(leads.saveSettings(scope, { sourceName: '<Мастерская>' }));
  const getAccess = () => {};
  const initial = submission();
  assert.match(leads.formHtml(first, getAccess), /&lt;Мастерская&gt;/);
  assert.throws(() => leads.submit({ formKey: first, input: { ...initial, consentVersion: undefined }, getAccess }),
    { code: 'WEBSITE_LEADS_CONSENT_REQUIRED' });
  assert.deepEqual(leads.submit({ formKey: first, input: initial, getAccess }), { accepted: true });
  const [legacy] = leads.list(scope).leads;
  db.prepare('DELETE FROM website_lead_broadcast_notices WHERE lead_id = ?').run(legacy.id);
  db.prepare('UPDATE website_leads SET recipient_id = ? WHERE id = ?').run('receiver', legacy.id);
  const replacement = formKey(leads.rotateFormKey(scope));
  assert.notEqual(replacement, first);
  assert.throws(() => leads.formHtml(first, getAccess), { status: 404 });
  assert.throws(() => leads.submit({ formKey: first, input: submission(), getAccess }), { status: 404 });
  assert.deepEqual(leads.submit({ formKey: first, input: initial, getAccess }), { accepted: true });
  assert.deepEqual(leads.testSubmit(scope, { input: initial }), { accepted: true });
  assert.equal(leads.list(scope).leads.filter(({ test }) => test).length, 1);
  assert.equal(leads.notices(scope, 'receiver').length, 2);
  assert.equal(leads.notices(scope, 'colleague').length, 1);
  assert.equal(leads.notices(scope, 'colleague')[0].title, 'Тестовая заявка с сайта');
  const legacyNotice = leads.notices(scope, 'receiver').find(({ leadId }) => leadId === legacy.id);
  leads.markNoticesRead(scope, 'receiver', [legacyNotice.id]);
  assert.ok(db.prepare('SELECT notice_read_at AS readAt FROM website_leads WHERE id = ?').get(legacy.id).readAt);
  db.close();
});

test('Tilda validates the connection without producing a lead and routes an authenticated delivery once', () => {
  const db = new DatabaseSync(':memory:');
  const timestamp = Date.UTC(2026, 11, 10, 12);
  let changes = 0;
  const leads = createWebsiteLeads(db, { clock: () => timestamp, onChange: () => { changes += 1; } });
  const { webhook, secret } = leads.createWebhook(scope, { name: 'Форма записи', provider: 'tilda' });
  assert.equal(websiteLeadWebhookRoute.exec(webhook.path)[1], webhook.id);
  assert.deepEqual(webhook.fields, { name: 'Name', phone: 'Phone', email: 'Email', message: 'Comments', eventId: 'tranid' });
  assert.equal(webhook.lastReceivedAt, null);
  assert.equal(leads.settings(scope).formPath, null);
  assert.equal(leads.isConfigured(scope), true);
  assert.equal(leads.isConfigured(second), false);
  assert.equal(JSON.stringify(leads.settings(scope)).includes(secret), false);
  const { secret_digest: digest } = db.prepare('SELECT secret_digest FROM website_lead_webhooks WHERE id = ?').get(webhook.id);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, secret);
  let checks = 0;
  const getAccess = selected => {
    assert.deepEqual(selected, scope);
    checks += 1;
  };
  const deliver = (input, key) => leads.receiveWebhook({ id: webhook.id, key, input, getAccess });
  const settingsChanges = changes;
  assert.deepEqual(deliver({ test: 'test' }), { accepted: true });
  assert.throws(() => deliver({ test: 'test', Phone: '+79000000001' }), { status: 401 });
  assert.deepEqual(leads.list(scope).leads, []);
  assert.deepEqual(leads.notices(scope, 'operator'), []);
  assert.equal(checks, 0);
  assert.equal(changes, settingsChanges);
  const data = { Name: 'Клиент', Phone: '8 (900) 000-00-01', Email: 'customer@example.com', Comments: 'На субботу',
    tranid: '467251:8442970', branchId: 'second', status: 'closed' };
  assert.deepEqual(deliver(data, secret), { accepted: true });
  assert.deepEqual(deliver(data, secret), { accepted: true });
  assert.throws(() => deliver({ ...data, Comments: 'На пятницу' }, secret), { status: 409 });
  const [record] = leads.list(scope).leads;
  assert.equal(record.name, 'Клиент');
  assert.equal(record.phone, '+79000000001');
  assert.equal(record.email, 'customer@example.com');
  assert.equal(record.message, 'На субботу');
  assert.equal(record.sourceName, 'Форма записи');
  assert.equal(record.status, 'new');
  assert.equal(db.prepare('SELECT consent_version FROM website_leads WHERE id = ?').get(record.id).consent_version, '');
  assert.equal(leads.settings(scope).webhooks[0].lastReceivedAt, new Date(timestamp).toISOString());
  assert.equal(leads.list(scope).leads.length, 1);
  assert.equal(leads.list(second).leads.length, 0);
  assert.equal(leads.notices(scope, 'operator').length, 1);
  assert.equal(checks, 1);
  assert.equal(changes, settingsChanges + 1);
  db.close();
});

test('one Tilda webhook accepts Latin and Cyrillic fields in URL-encoded deliveries', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const leads = createWebsiteLeads(db);
  const { webhook, secret } = leads.createWebhook(scope, { name: 'Форма записи', provider: 'tilda' });
  const getAccess = selected => assert.deepEqual(selected, scope);
  function deliver(fields) {
    const body = new URLSearchParams(fields).toString();
    const formParams = new URLSearchParams(body);
    return leads.receiveWebhook({ id: webhook.id, key: secret, input: Object.fromEntries(formParams), formParams, getAccess });
  }

  const latin = { Name: 'Клиент первого сайта', Phone: '+79000000011', tranid: 'form:101' };
  const cyrillic = {
    Имя: 'Клиент второго сайта', Телефон: '+7 (900) 000-00-12', Услуги: 'Полировка',
    'Марка авто': 'Volvo XC90', 'Забрать и вернуть авто': 'yes', 'Согласие на обработку': 'yes',
    tranid: 'form:102', formid: 'form42',
  };
  assert.deepEqual(deliver(latin), { accepted: true });
  assert.deepEqual(deliver(cyrillic), { accepted: true });
  assert.deepEqual(deliver(cyrillic), { accepted: true });

  const records = leads.list(scope).leads;
  assert.equal(records.length, 2);
  assert.equal(records.find(record => record.phone === '+79000000011')?.name, latin.Name);
  const localized = records.find(record => record.phone === '+79000000012');
  assert.equal(localized?.name, cyrillic.Имя);
  const { lead: { fields } } = leads.details(scope, localized.id);
  assert.deepEqual(fields, [
    { name: 'Услуги', value: 'Полировка' },
    { name: 'Марка авто', value: 'Volvo XC90' },
    { name: 'Забрать и вернуть авто', value: 'yes' },
    { name: 'Согласие на обработку', value: 'yes' },
  ]);
  const notices = leads.notices(scope, 'operator');
  assert.equal(notices.length, 2);
  assert.equal(notices.filter(notice => notice.leadId === localized.id).length, 1);
});

test('explicit Tilda mappings take precedence over default aliases', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const leads = createWebsiteLeads(db);
  const { webhook, secret } = leads.createWebhook(scope, { name: 'Форма записи', provider: 'tilda',
    fields: { name: 'client_name', phone: 'client_phone' } });
  const deliver = input => leads.receiveWebhook({ id: webhook.id, key: secret, input, getAccess: () => {} });
  const aliases = { Name: 'Обычное имя', Phone: '+79000000013', Имя: 'Имя из формы', Телефон: '+79000000014', tranid: 'form:103' };
  assert.throws(() => deliver(aliases), { status: 400 });
  assert.deepEqual(deliver({ ...aliases, client_name: 'Явно заданное имя', client_phone: '+79000000015' }), { accepted: true });
  const [record] = leads.list(scope).leads;
  assert.equal(record.name, 'Явно заданное имя');
  assert.equal(record.phone, '+79000000015');
});

test('webhook mappings, event IDs, keys and availability are scoped per source', () => {
  const db = new DatabaseSync(':memory:');
  const leads = createWebsiteLeads(db);
  const original = leads.createWebhook(scope, { name: 'Конструктор', provider: 'webhook',
    fields: { name: 'data.customer', email: 'data.email', message: 'description', eventId: 'delivery.id' } });
  const parallel = leads.createWebhook(scope, { name: 'Другой сайт', provider: 'webhook',
    fields: { name: 'data.customer', email: 'data.email', eventId: 'delivery.id' } });
  const anotherBranch = leads.createWebhook(second, { name: 'Сайт другого филиала', provider: 'webhook',
    fields: { email: 'data.email', eventId: 'delivery.id' } });
  const getAccess = () => {};
  const data = { data: { customer: 'Запись', email: 'customer@example.com' }, description: 'Комментарий',
    delivery: { id: 142 }, test: 'test' };
  const post = ({ webhook: { id }, secret }, input = data) => leads.receiveWebhook({ id, key: secret, input, getAccess });
  assert.throws(() => post(original, { test: 'test' }), { status: 400 });
  assert.throws(() => post({ webhook: original.webhook, secret: parallel.secret }), { status: 401 });
  assert.throws(() => leads.updateWebhook(second, original.webhook.id, { active: false }), { status: 404 });
  assert.throws(() => leads.rotateWebhookKey(second, original.webhook.id), { status: 404 });
  assert.throws(() => leads.updateWebhook(scope, original.webhook.id, { fields: { email: 'data.__proto__.email' } }), { status: 400 });
  assert.throws(() => leads.updateWebhook(scope, original.webhook.id, { fields: { message: 'data.api_key' } }), { status: 400 });
  assert.throws(() => leads.receiveWebhook({ id: original.webhook.id, key: original.secret, input: data,
    getAccess: () => { throw new RequestError(403, 'Филиал не принимает заявки.'); } }), { status: 403 });
  assert.deepEqual(post(original), { accepted: true });
  assert.deepEqual(post(parallel), { accepted: true });
  assert.deepEqual(post(anotherBranch), { accepted: true });
  assert.equal(leads.list(scope).leads.length, 2);
  assert.equal(leads.list(second).leads.length, 1);
  assert.ok(leads.list(scope).leads.some(lead => lead.email === 'customer@example.com' && lead.phone === '' &&
    lead.sourceName === 'Конструктор' && lead.message === 'Комментарий'));

  const rotated = leads.rotateWebhookKey(scope, original.webhook.id);
  assert.notEqual(rotated.secret, original.secret);
  assert.equal(rotated.webhook.path, original.webhook.path);
  assert.throws(() => post(original), { status: 401 });
  assert.deepEqual(post(rotated), { accepted: true });
  assert.equal(leads.list(scope).leads.length, 2);
  const { webhook: inactive } = leads.updateWebhook(scope, rotated.webhook.id, { active: false, fields: { email: '' } });
  assert.equal(inactive.active, false);
  assert.equal(inactive.fields.email, 'email');
  assert.equal(inactive.fields.name, 'data.customer');
  assert.throws(() => post(rotated), { status: 404 });
  assert.equal(leads.isConfigured(scope), true);
  leads.updateWebhook(scope, parallel.webhook.id, { active: false });
  assert.equal(leads.isConfigured(scope), false);
  assert.equal(leads.list(scope).leads.length, 2);
  db.close();
});

test('submission details retain safe form fields without exposing them in lists and notices', () => {
  const db = new DatabaseSync(':memory:');
  const leads = createWebsiteLeads(db);
  const { webhook, secret } = leads.createWebhook(scope, { name: 'Форма записи', provider: 'webhook',
    fields: { phone: 'contact.phone', email: 'contact.email', eventId: 'data.deliveryToken' } });
  const input = {
    name: 'Клиент', contact: { phone: '+79000000011', email: 'customer@example.com', Access_Token: 'hidden', city: 'Москва' },
    data: { deliveryToken: 'private-id', car: 'Volvo XC90', options: ['Мойка', 0, false, null], empty: '', checked: true },
    items: [{ service: 'Полировка', password: 'hidden' }, { service: 'Керамика', 'API-key': 'hidden' }],
    'user[Пароль]': 'hidden', 'form.credentials': 'hidden', Authorization: 'hidden', 'X-Solve-Webhook-Key': 'hidden', AuthKey: 'hidden',
    'utm_source': 'hidden', 'tildaspec-formname': 'hidden', COOKIES: 'hidden', _ym_uid: 'hidden',
    'text note': '  первая\r\nвторая\tстрока\u0000  ',
  };
  const getAccess = () => {};
  const post = data => leads.receiveWebhook({ id: webhook.id, key: secret, input: data, getAccess });
  assert.deepEqual(post(input), { accepted: true });
  assert.deepEqual(post({ ...input, 'text note': 'Retry must not replace the first submission' }), { accepted: true });
  const [record] = leads.list(scope).leads;
  assert.equal(leads.list(scope).leads.length, 1);
  assert.deepEqual(leads.details(scope, record.id), { ...record, lead: { ...record, fields: [
    { name: 'contact.city', value: 'Москва' },
    { name: 'data.car', value: 'Volvo XC90' },
    { name: 'data.options', value: 'Мойка\n0\nfalse' },
    { name: 'data.checked', value: 'true' },
    { name: 'items[1].service', value: 'Полировка' },
    { name: 'items[2].service', value: 'Керамика' },
    { name: 'text note', value: 'первая\nвторая строка' },
  ] } });
  assert.equal(JSON.stringify(leads.list(scope)).includes('Volvo XC90'), false);
  assert.equal(JSON.stringify(leads.notices(scope, 'operator')).includes('Volvo XC90'), false);
  assert.equal(db.prepare('SELECT fields FROM website_lead_field_details WHERE lead_id = ?').get(record.id).fields.includes('hidden'), false);
  assert.throws(() => leads.details(second, record.id), { status: 404 });
  assert.throws(() => leads.details({ ...scope, tenantId: 'outside' }, record.id), { status: 404 });
  db.close();
});

test('submission detail limits bound extra fields without rejecting a valid lead', () => {
  const db = new DatabaseSync(':memory:');
  const leads = createWebsiteLeads(db);
  const { webhook, secret } = leads.createWebhook(scope, { name: 'Внешняя форма', provider: 'webhook' });
  const post = input => leads.receiveWebhook({ id: webhook.id, key: secret, input, getAccess: () => {} });
  const tooDeep = { a: { b: { c: { d: { e: { f: { g: { h: 'hidden' } } } } } } } };
  const large = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`line-${index}`, 'а'.repeat(2500)]));
  const many = Object.fromEntries(Array.from({ length: 65 }, (_, index) => [`choice-${index}`, index]));
  post({ ...tooDeep, ...large, phone: '+79000000011', eventId: 'large' });
  post({ ...many, phone: '+79000000012', eventId: 'many' });
  const [big, numerous] = ['+79000000011', '+79000000012'].map(phone => {
    const record = leads.list(scope).leads.find(candidate => candidate.phone === phone);
    return leads.details(scope, record.id).lead.fields;
  });
  assert.equal(big[0].name, 'line-0');
  assert.equal(big[0].value.length, 2000);
  assert.equal(big.reduce((total, { name, value }) => total + name.length + value.length, 0), 16_000);
  assert.equal(numerous.length, 60);
  assert.deepEqual(numerous.at(-1), { name: 'choice-59', value: '59' });
  db.close();
});

test('website lead email migration keeps older form deliveries valid and allows both modes in a branch', () => {
  const db = new DatabaseSync(':memory:');
  const existing = createWebsiteLeads(db);
  const key = formKey(existing.saveSettings(second, { sourceName: 'Опубликованная форма' }));
  const input = submission();
  existing.submit({ formKey: key, input, getAccess: () => {} });
  db.exec('ALTER TABLE website_leads DROP COLUMN email');
  db.exec('DROP TABLE website_lead_field_details');

  const leads = createWebsiteLeads(db);
  const [legacy] = leads.list(second).leads;
  assert.equal(legacy.email, '');
  assert.deepEqual(leads.details(second, legacy.id).lead.fields, []);
  assert.deepEqual(leads.submit({ formKey: key, input, getAccess: () => {} }), { accepted: true });
  assert.equal(leads.list(second).leads.length, 1);
  leads.createWebhook(scope, { name: 'Внешняя форма', provider: 'webhook' });
  assert.equal(leads.isConfigured(scope), true);
  assert.throws(() => leads.rotateFormKey(scope), { status: 409 });
  const ownForm = leads.saveSettings(scope, { sourceName: 'Встроенная форма' });
  assert.match(ownForm.formPath, websiteLeadFormRoute);
  assert.equal(ownForm.webhooks.length, 1);
  assert.equal(ownForm.configured, true);
  createWebsiteLeads(db); // Starting another process after the additive migration is safe.
  db.close();
});
