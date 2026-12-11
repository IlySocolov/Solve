import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBilling } from './platform-billing.mjs';

const actor = { id: 'finance-fixture', platformRole: 'finance' };

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let date = '2026-01-01';
  const companies = new Map([
    ['trial', { name: 'Автосервис на пробном периоде', inn: '1234567890', status: 'active' }],
    ['regular', { name: 'Автосервис без пробного периода', inn: '9876543210', status: 'active' }],
  ]);
  const options = {
    clock: () => new Date(`${date}T10:00:00+03:00`),
    identity: { organizationById: (id) => companies.get(id), audit() {} },
    seller: {
      legalName: 'Поставщик тестового доступа', inn: '1122334455', bankName: 'Тестовый банк',
      bik: '012345678', account: '01234567890123456789',
    },
  };
  const billing = createBilling(db, options);
  const post = (path, body) => billing.handle({ path, method: 'POST', body, actor });
  const { plan } = post('/plans', { code: 'service', name: 'Автосервис', amountKopecks: 100_000,
    intervalMonths: 1, graceDays: 3, vatLabel: 'Без НДС' });
  return {
    billing, post, plan, db, options,
    setDate(value) { date = value; },
    issue(tenantId) { return post('/invoices', { tenantId }).invoice; },
    pay(invoice, externalId, amountKopecks = invoice.amountKopecks) {
      return post('/payments', { invoiceId: invoice.id, externalId, occurredAt: date, amountKopecks, reason: 'Тестовое поступление' });
    },
  };
}

test('trial and prepaid invoices expose the same coverage to admin and tenant', (t) => {
  const { plan, post, issue, pay, billing, setDate } = setup(t);
  assert.equal(billing.access('trial').status, 'unconfigured');
  assert.equal(billing.revision('trial'), 0);
  const { subscription } = post('/subscriptions', { tenantId: 'trial', planId: plan.id, trialDays: 14 });
  assert.equal(subscription.status, 'trial');
  assert.ok(subscription.canWrite && subscription.canRead);
  assert.equal(billing.revision('trial'), 1);
  const invoice = issue('trial');
  assert.deepEqual([invoice.periodStart, invoice.periodEnd], ['2026-01-15', '2026-02-15']);
  const afterIssue = billing.revision('trial');
  assert.ok(afterIssue > 1);
  assert.equal(issue('trial').id, invoice.id);
  assert.equal(billing.revision('trial'), afterIssue);
  const first = pay(invoice, 'first-transfer', 49_000);
  assert.equal(first.invoice.status, 'partial');
  assert.equal(billing.access('trial').paidThrough, null);
  const mark = billing.revision('trial');
  const paid = pay(invoice, 'remaining-transfer', 51_000);
  assert.equal(paid.invoice.status, 'paid');
  assert.ok(billing.revision('trial') > mark);
  const afterPayment = billing.revision('trial');
  assert.equal(pay(invoice, 'remaining-transfer', 51_000).payment.id, paid.payment.id);
  assert.equal(billing.revision('trial'), afterPayment);
  assert.equal(billing.revision('regular'), 0);
  assert.deepEqual(billing.customer('trial').subscription, billing.access('trial'));
  const beforeStart = billing.access('trial');
  assert.equal(beforeStart.status, 'trial');
  assert.equal(beforeStart.paidThrough, invoice.periodEnd);
  assert.equal(beforeStart.accessUntil, invoice.periodEnd);
  setDate(invoice.periodStart);
  assert.equal(billing.access('trial').status, 'active');
  const next = issue('trial');
  assert.equal(next.periodStart, invoice.periodEnd);
  pay(next, 'next-month');
  assert.equal(billing.access('trial').paidThrough, next.periodEnd);
  assert.equal(billing.access('trial').accessUntil, next.periodEnd);
  const cancelled = post('/subscriptions/trial/cancel', { reason: 'Тест отмены' }).subscription;
  assert.equal(cancelled.cancelAt, next.periodEnd);
  assert.equal(cancelled.graceUntil, next.periodEnd);
  setDate(next.periodEnd);
  assert.equal(billing.access('trial').status, 'ended');
  assert.equal(billing.access('trial').canRead, false);
});

test('an expired invoice remains collectible while a new invoice restores current access', async (t) => {
  const { plan, post, issue, pay, billing, setDate } = setup(t);
  const { subscription } = post('/subscriptions', { tenantId: 'regular', planId: plan.id });
  assert.equal(subscription.status, 'restricted');
  assert.equal(subscription.graceUntil, subscription.accessUntil);
  assert.ok(subscription.canRead && !subscription.canWrite);
  const oldInvoice = issue('regular');
  setDate('2026-02-10');
  await billing.tick();
  assert.deepEqual(billing.customer('regular').invoices.map(({ id }) => id), [oldInvoice.id]);
  const renewed = issue('regular');
  assert.notEqual(renewed.id, oldInvoice.id);
  assert.deepEqual([renewed.periodStart, renewed.periodEnd], ['2026-02-10', '2026-03-10']);
  assert.equal(issue('regular').id, renewed.id);
  const oldPayment = pay(oldInvoice, 'payment-for-old-period');
  assert.equal(oldPayment.invoice.periodEnded, true);
  assert.equal(billing.access('regular').status, 'restricted');
  pay(renewed, 'payment-for-current-period');
  assert.equal(billing.access('regular').status, 'active');
  assert.ok(billing.access('regular').canWrite);
  setDate('2026-03-10');
  assert.equal(billing.access('regular').status, 'grace');
  assert.ok(billing.access('regular').canWrite);
  setDate('2026-03-13');
  assert.equal(billing.access('regular').status, 'restricted');
  assert.ok(!billing.access('regular').canWrite && billing.access('regular').canRead);
  post('/subscriptions/regular/extend', { until: '2026-03-20', reason: 'Продление на неделю' });
  assert.equal(billing.access('regular').status, 'active');
  assert.equal(billing.access('regular').paidThrough, renewed.periodEnd);
});

test('a manual extension follows trial access without shortening or relabelling the trial', (t) => {
  const { plan, post, billing, setDate } = setup(t);
  post('/subscriptions', { tenantId: 'trial', planId: plan.id, trialDays: 14 });
  const extended = post('/subscriptions/trial/extend', { until: '2026-01-22', reason: 'Дополнительное время' }).subscription;
  assert.equal(extended.status, 'trial');
  assert.equal(extended.trialUntil, '2026-01-15');
  assert.equal(extended.accessUntil, '2026-01-22');
  assert.equal(extended.paidThrough, null);
  setDate('2026-01-15');
  assert.equal(billing.access('trial').status, 'active');
});

test('in-app billing notices stay visible without email until the underlying action becomes obsolete', async (t) => {
  const { plan, post, issue, pay, billing, setDate } = setup(t);
  post('/subscriptions', { tenantId: 'trial', planId: plan.id, trialDays: 14 });
  const invoice = issue('trial');
  assert.ok(billing.customer('trial').notices.some(({ subject }) => subject === `Счёт ${invoice.reference} готов`));

  setDate('2026-01-08');
  await billing.tick();
  const reminders = () => billing.customerNotices('trial').filter(({ subject }) => subject.startsWith('Приближается'));
  const [early] = reminders();
  assert.ok(early);
  const previousRevision = billing.revision('trial');
  setDate('2026-01-14');
  await billing.tick();
  assert.ok(billing.revision('trial') > previousRevision);
  const [latest] = reminders();
  assert.equal(reminders().length, 1);
  assert.notEqual(latest.id, early.id);
  pay(invoice, 'payment-after-reminder');
  assert.deepEqual(reminders(), []);
  assert.ok(billing.customer('trial').notices.some(({ subject }) => subject === `Счёт ${invoice.reference} оплачен`));
  assert.throws(() => post(`/notifications/${latest.id}/retry`, {}), { status: 409 });

  const { document } = post('/documents', {
    tenantId: 'trial', invoiceId: invoice.id, kind: 'act', number: 'A-1', documentDate: '2026-01-14',
    fileName: 'fixture.pdf', contentBase64: Buffer.from('%PDF-1.4\n%%EOF').toString('base64'),
  });
  const documentNotice = billing.customer('trial').notices.find(({ message }) => message.includes('№ A-1'));
  assert.ok(documentNotice);
  post(`/documents/${document.id}/revoke`, { reason: 'Документ заменён' });
  assert.ok(!billing.customer('trial').notices.some(({ id }) => id === documentNotice.id));

  const next = issue('trial');
  assert.ok(billing.customer('trial').notices.some(({ subject }) => subject === `Счёт ${next.reference} готов`));
  post(`/invoices/${next.id}/void`, { reason: 'Счёт заменён' });
  assert.ok(!billing.customer('trial').notices.some(({ subject }) => subject === `Счёт ${next.reference} готов`));
});

test('migration restores legacy billing notices only for still valid records', async (t) => {
  const { plan, post, issue, pay, billing, setDate, db, options } = setup(t);
  post('/subscriptions', { tenantId: 'trial', planId: plan.id, trialDays: 14 });
  const invoice = issue('trial');
  setDate('2026-01-14');
  await billing.tick();
  pay(invoice, 'legacy-payment');
  const next = issue('trial');
  post(`/invoices/${next.id}/void`, { reason: 'Старый отменённый счёт' });
  assert.ok(billing.customer('trial').notices.length > 0);

  db.exec(`
    DROP VIEW billing_visible_notices;
    DROP INDEX billing_in_app_notices;
    ALTER TABLE billing_notifications DROP COLUMN hidden_reason;
    UPDATE billing_notifications SET status = 'skipped', last_error = 'В карточке компании нет email для оплаты.';
  `);
  const restored = createBilling(db, options);
  const notes = restored.customerNotices('trial').map(({ subject }) => subject);
  assert.ok(notes.includes(`Счёт ${invoice.reference} оплачен`));
  assert.ok(notes.includes(`Счёт ${invoice.reference} готов`));
  assert.ok(!notes.includes(`Счёт ${next.reference} готов`));
  assert.ok(!notes.some((subject) => subject.startsWith('Приближается')));
});
