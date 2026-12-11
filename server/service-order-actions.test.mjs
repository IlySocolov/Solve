import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { serviceOrderRecommendations, serviceOrderRecommendationsLimit } from '../shared/service-order-recommendations.mjs';
import { serviceOrderMargins } from '../src/crm/orderProfit.js';
import { createWorkspace } from './crm-workspace.mjs';
import { recordPayment } from './orders.mjs';

test('customer decisions, document versions and payment refunds preserve one service order history', async (t) => {
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'service' });
  const actor = { id: 'intake-manager', name: 'Тестовый приёмщик' };
  const server = createServer((request, response) => workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
    requireServiceSession: () => ({ account: actor }),
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function call(path, method, input, status = 200) {
    const response = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: input && JSON.stringify(input),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const { bays: [bay], employees: [employee], enterpriseProfile } = await call('/state?enterprise=service', 'GET');
  assert.deepEqual(enterpriseProfile.inspectionChecklistItems, []);
  await call('/enterprise-profile', 'PATCH', {
    inspectionChecklistItems: [{ id: 'wipers', label: 'Стеклоочистители' }],
  });
  const standard = { id: 'base', name: 'Осмотр', price: 1000, costPrice: 100, pieceworkAccrued: 75 };
  const defect = { id: 'defect', name: 'Крепление бампера', kind: 'part', price: 300, approval: 'pending', approvalReason: 'Скрытый дефект' };
  const followup = { id: 'later', name: 'Подкраска', price: 80, approval: 'pending', approvalReason: 'Скол' };
  const inspectionChecklist = [{ id: 'wipers', label: 'Стеклоочистители', status: 'issue', note: 'Щётки изношены' }];
  const fallback = employee ?? await call('/catalog/employees', 'POST', { enterprise: 'service', name: 'Исполнитель' }, 201);
  const order = await call('/orders', 'POST', { enterprise: 'service', plate: 'А150АА777', employeeId: fallback.id,
    clientName: 'Заказчик испытаний', inspection: 'Царапина', intakeEquipment: 'Два ключа', items: [standard, defect, followup],
    inspectionChecklist, urgentRecommendations: 'Заменить лампу', recommendations: 'Запланировать окраску',
  }, 201);
  const path = '/orders/' + order.id;
  const documents = path + '/documents';
  const patch = (input, status) => call(path, 'PATCH', { enterprise: 'service', ...input }, status);
  for (const type of ['order', 'request', 'handover', 'act', 'invoice', 'upd']) {
    const incomplete = await call(documents, 'POST', { type }, 409);
    assert.equal(incomplete.code, 'SERVICE_DOCUMENT_PROFILE_REQUIRED');
    assert.match(incomplete.error, /ИНН/);
    assert.match(incomplete.error, /адрес/i);
  }
  assert.deepEqual(await call(documents, 'GET'), []);
  const profile = { name: 'Тестовый автосервис', inn: '7701234560', address: 'Улица Испытаний, дом 1' };
  await call('/enterprise-profile', 'PATCH', { inn: profile.inn, address: profile.address });
  const defaultName = await call(documents, 'POST', { type: 'handover' }, 409);
  assert.equal(defaultName.code, 'SERVICE_DOCUMENT_PROFILE_REQUIRED');
  assert.match(defaultName.error, /Название предприятия/);
  await call('/enterprise-profile', 'PATCH', { name: profile.name });
  const prematureUpd = await call(documents, 'POST', { type: 'upd' }, 409);
  assert.match(prematureUpd.error, /завершите работы/i);
  assert.equal(prematureUpd.code, undefined);
  await patch({ status: 'in_progress', bayId: bay.id });
  const { items: existingVersions, preview: activePreview } = await call(documents + '?preview=1', 'GET');
  assert.deepEqual(existingVersions, []);
  assert.deepEqual(activePreview.order.inspectionChecklist, inspectionChecklist);
  assert.equal(activePreview.order.urgentRecommendations, 'Заменить лампу');
  assert.equal(activePreview.order.recommendations, 'Запланировать окраску');
  assert.match(activePreview.issues.act, /согласуйте/);
  assert.equal((await call(documents, 'POST', { type: 'act', previewRevision: activePreview.revision }, 409)).code, 'SERVICE_DOCUMENT_ACT_BLOCKED');
  const savedWhileActive = await patch({ notes: 'Ожидаем согласования запчасти' });
  assert.equal((await call(documents, 'POST', { type: 'request', expectedUpdatedAt: activePreview.order.updatedAt,
    previewRevision: activePreview.revision }, 409)).code, 'SERVICE_DOCUMENT_PREVIEW_CHANGED');
  assert.deepEqual(await call(documents, 'GET'), []);
  const approvalRequired = await patch({ status: 'ready' }, 409);
  assert.equal(approvalRequired.code, 'ORDER_APPROVALS_PENDING');
  assert.match(approvalRequired.error, /Перед завершением работ/);
  assert.deepEqual(approvalRequired.action, { field: 'approval', itemIds: [defect.id, followup.id] });
  assert.equal((await patch({ status: 'ready', items: [defect, followup] }, 409)).code, 'ORDER_APPROVALS_PENDING');
  assert.deepEqual(await call(path + '/current', 'GET'), savedWhileActive);

  const waiting = await patch({ status: 'waiting', waitReason: 'Согласование' });
  assert.equal(waiting.status, 'waiting');
  assert.equal((await patch({ status: 'ready' }, 409)).code, 'ORDER_APPROVALS_PENDING');

  const original = await call(documents, 'POST', { type: 'handover' }, 201);
  assert.equal(original.order.intakeEquipment, 'Два ключа');
  assert.deepEqual(original.order.inspectionChecklist, inspectionChecklist);
  assert.equal(original.order.urgentRecommendations, 'Заменить лампу');
  assert.equal(original.order.recommendations, 'Запланировать окраску');
  assert.equal(original.order.items.length, 1);
  assert.equal(original.order.items[0].costPrice, undefined);
  assert.equal(original.actor.name, actor.name);
  assert.equal(original.profile.address, profile.address);
  const invoiceWithoutBank = await call(documents, 'POST', { type: 'invoice' }, 409);
  assert.equal(invoiceWithoutBank.code, 'SERVICE_DOCUMENT_PROFILE_REQUIRED');
  for (const field of [/банк/i, /БИК/, /расч[её]тный сч[её]т/i]) assert.match(invoiceWithoutBank.error, field);
  assert.deepEqual((await call(documents, 'GET')).map(({ id }) => id), [original.id]);
  const bankFields = { bankName: 'Банк испытаний', bankBik: '044525000', settlementAccount: '40702810000000000001' };
  await call('/enterprise-profile', 'PATCH', bankFields);
  const invoice = await call(documents, 'POST', { type: 'invoice' }, 201);
  assert.equal(invoice.profile.settlementAccount, bankFields.settlementAccount);

  const expired = await call(path + '/approval-link', 'POST', {}, 201);
  const link = await call(path + '/approval-link', 'POST', {}, 201);
  assert.throws(() => workspace.publicApproval('view', { token: expired.token }), { status: 404 });
  const publicView = workspace.publicApproval('view', link);
  assert.equal(publicView.items.length, 2);
  assert.equal(publicView.clientName, undefined);
  let fresh = await call(path + '/current', 'GET');
  const beforeDecision = fresh.updatedAt;
  const result = workspace.publicApproval('respond', { ...link, itemId: 'defect', decision: 'approved' });
  assert.equal(result.items[0].status, 'approved');
  assert.equal(workspace.publicApproval('respond', { ...link, itemId: 'defect', decision: 'approved' }).items[0].status, 'approved');
  assert.equal((await patch({ expectedUpdatedAt: beforeDecision, notes: 'устаревшая правка' }, 409)).code, 'ORDER_VERSION_CHANGED');
  fresh = await call(path + '/current', 'GET');
  assert.equal(fresh.items[1].decisionSource, 'client');
  assert.equal(fresh.total, 1300);
  await patch({ intakeEquipment: 'Один ключ', items: fresh.items.map((item) => item.id === 'later' ? { ...item, approval: 'deferred' } : item) });
  const ready = await patch({ status: 'ready' });
  const { preview: readyPreview } = await call(documents + '?preview=1', 'GET');
  assert.equal(readyPreview.issues.act, undefined);
  await call('/enterprise-profile', 'PATCH', { address: 'Новый адрес автосервиса' });
  assert.equal((await call(documents, 'POST', { type: 'act', expectedUpdatedAt: ready.updatedAt,
    previewRevision: readyPreview.revision }, 409)).code, 'SERVICE_DOCUMENT_PREVIEW_CHANGED');
  const { preview: refreshedPreview } = await call(documents + '?preview=1', 'GET');
  const act = await call(documents, 'POST', { type: 'act', expectedUpdatedAt: refreshedPreview.order.updatedAt,
    previewRevision: refreshedPreview.revision }, 201);
  assert.deepEqual(act.order, refreshedPreview.order);
  assert.deepEqual(act.profile, refreshedPreview.profile);
  assert.deepEqual(act.parts, refreshedPreview.parts);
  const reorderedItems = [...ready.items, { ...defect, id: 'additional-part', name: 'Новый крепёж' }];
  const saveWhileReady = await patch({ items: reorderedItems }, 409);
  assert.equal(saveWhileReady.code, 'ORDER_APPROVALS_PENDING');
  assert.match(saveWhileReady.error, /Перед сохранением наряда/);
  assert.deepEqual(saveWhileReady.action, { field: 'approval', itemIds: ['additional-part'] });
  const issueWhilePending = await patch({ status: 'delivered', items: reorderedItems,
    payment: { amount: 700, method: 'cash', requestId: 'stopped-delivery-receipt' },
  }, 409);
  assert.equal(issueWhilePending.code, 'ORDER_APPROVALS_PENDING');
  assert.match(issueWhilePending.error, /Перед выдачей автомобиля/);
  assert.deepEqual(issueWhilePending.action, { field: 'approval', itemIds: ['additional-part'] });
  assert.deepEqual(await call(path + '/current', 'GET'), ready);
  const paymentPath = path + '/payments';
  const receipt = { enterprise: 'service', amount: 100, method: 'transfer', requestId: 'receipt-1' };
  await call(paymentPath, 'POST', { enterprise: 'service', amount: 100, method: 'transfer' }, 400);
  const addReceipt = (input = receipt, status = 201) => call(paymentPath, 'POST', input, status);
  assert.equal((await addReceipt({ ...receipt, method: 'card' }, 403)).code, 'CARD_TERMINAL_REQUIRED');
  const [paidOnce, concurrentRetry] = await Promise.all([addReceipt(), addReceipt()]);
  assert.deepEqual(concurrentRetry, paidOnce);
  assert.equal(paidOnce.payments.length, 1);
  assert.equal(paidOnce.paid, 100);
  assert.equal((await addReceipt({ ...receipt, amount: 200 }, 409)).code, 'PAYMENT_REQUEST_CONFLICT');
  const paidTwice = await addReceipt({ ...receipt, requestId: 'receipt-2' });
  assert.equal(paidTwice.payments.length, 2);
  assert.equal(paidTwice.paid, 200);

  const delivery = { status: 'delivered', expectedUpdatedAt: paidTwice.updatedAt,
    payment: { amount: 700, method: 'cash', requestId: 'delivery-receipt-1' } };
  assert.equal((await patch({ ...delivery, payment: { ...delivery.payment, method: 'card' } }, 403)).code, 'CARD_TERMINAL_REQUIRED');
  fresh = await patch(delivery);
  const payment = fresh.payments[2];
  assert.deepEqual(await patch(delivery), fresh);
  assert.deepEqual(await addReceipt(), fresh);
  assert.equal((await patch({ ...delivery, notes: 'Другое изменение' }, 409)).code, 'PAYMENT_REQUEST_CONFLICT');
  const refund = { enterprise: 'service', paymentId: payment.id, requestId: 'refund-1', amount: 200, reason: 'Согласованный возврат' };
  fresh = await call(path + '/refunds', 'POST', refund, 201);
  assert.equal(fresh.paid, 700);
  assert.equal((await call(path + '/refunds', 'POST', refund, 201)).refunds.length, 1);
  await call(path + '/refunds', 'POST', { ...refund, requestId: 'refund-2', amount: 501 }, 409);
  await call('/enterprise-profile', 'PATCH', { name: 'Другой автосервис', address: '', settlementAccount: '' });
  assert.equal((await call(documents, 'POST', { type: 'order' }, 409)).code, 'SERVICE_DOCUMENT_PROFILE_REQUIRED');
  const archived = await call(documents, 'GET');
  assert.deepEqual(archived.map(({ id }) => id), [act.id, invoice.id, original.id]);
  assert.equal(archived[2].order.intakeEquipment, 'Два ключа');
  assert.equal(archived[2].profile.name, profile.name);
  assert.equal(archived[2].profile.address, profile.address);
  assert.equal(archived[0].profile.settlementAccount, bankFields.settlementAccount);
  assert.equal(serviceOrderMargins(fresh).pieceworkCost, 75);
  const history = await call(path + '/history', 'GET');
  assert.equal(history.filter(({ event }) => event === 'payment.recorded').length, 3);
  assert.equal(history.filter(({ event }) => event === 'payment.refunded').length, 1);
  assert.equal(history[0].details.actor.name, actor.name);

  await call('/enterprise-profile', 'PATCH', profile);
  const legacy = await call('/orders', 'POST', { enterprise: 'service', plate: 'А151АА777', clientName: profile.name,
    items: [{ id: 'legacy-base', name: 'Осмотр', price: 100 }, defect, followup],
  }, 201);
  workspace.db.prepare('UPDATE orders SET document = ? WHERE enterprise = ? AND id = ?')
    .run(JSON.stringify({ ...legacy, status: 'ready', completedAt: legacy.updatedAt }), 'service', legacy.id);
  const legacyPath = '/orders/' + legacy.id;
  const blockedUpd = await call(legacyPath + '/documents', 'POST', { type: 'upd' }, 409);
  assert.match(blockedUpd.error, /Перед оформлением УПД согласуйте/);
  const legacyLink = await call(legacyPath + '/approval-link', 'POST', {}, 201);
  const firstLegacyDecision = workspace.publicApproval('respond', { ...legacyLink, itemId: defect.id, decision: 'declined' });
  assert.deepEqual(firstLegacyDecision.items.map(({ status }) => status), ['declined', 'pending']);
  const blockedLegacySave = await call(legacyPath, 'PATCH', { enterprise: 'service', notes: 'Уточнение' }, 409);
  assert.equal(blockedLegacySave.code, 'ORDER_APPROVALS_PENDING');
  assert.deepEqual(blockedLegacySave.action, { field: 'approval', itemIds: [followup.id] });
  const secondLegacyDecision = workspace.publicApproval('respond', { ...legacyLink, itemId: followup.id, decision: 'declined' });
  assert.deepEqual(secondLegacyDecision.items.map(({ status }) => status), ['declined', 'declined']);
  assert.equal((await call(legacyPath, 'PATCH', { enterprise: 'service', notes: 'Уточнение' })).status, 'ready');

  await t.test('invoice projects the selected organization and freezes the printed buyer at issuance', async () => {
    await call('/enterprise-profile', 'PATCH', { ...profile, ...bankFields });
    const buyer = { name: 'ООО Автопарк на тесте', inn: '7701234562', kpp: '770201001', ogrn: '1237700123456',
      address: 'Первый адрес заказчика', phone: '+7 900 000-01-00' };
    const company = await call('/organizations', 'POST', { ...buyer, kinds: ['customer'] }, 201);
    const contact = 'Иван, диспетчер автопарка';
    const individual = await call('/orders', 'POST', { enterprise: 'service', plate: 'А152АА777', clientName: contact,
      items: [{ name: 'Диагностика автомобиля', price: 2500 }],
    }, 201);
    const orderPath = '/orders/' + individual.id;
    const documentPath = orderPath + '/documents';
    const preview = async () => (await call(documentPath + '?preview=1', 'GET')).preview;
    const issueInvoice = (source, status = 201) => call(documentPath, 'POST', { type: 'invoice',
      expectedUpdatedAt: source.order.updatedAt, previewRevision: source.invoice.revision,
    }, status);
    const individualPreview = await preview();
    assert.equal(individualPreview.invoice.buyer, null);
    assert.equal(individualPreview.order.clientName, contact);

    const selected = await call(orderPath, 'PATCH', { enterprise: 'service', organizationId: company.id,
      expectedUpdatedAt: individual.updatedAt });
    assert.equal(selected.organizationId, company.id);
    assert.equal(selected.clientOrganization.name, buyer.name);
    const originalPreview = await preview();
    assert.deepEqual(originalPreview.invoice.buyer, buyer);
    const first = await issueInvoice(originalPreview);
    assert.deepEqual(first.order.clientOrganization, buyer);
    assert.equal(first.order.clientName, contact);

    const revisedBuyer = { ...buyer, name: 'ООО Автопарк после уточнения', kpp: '770301001', address: 'Новый адрес заказчика' };
    await call('/organizations/' + company.id, 'PATCH', revisedBuyer);
    const stale = await issueInvoice(originalPreview, 409);
    assert.equal(stale.code, 'SERVICE_DOCUMENT_PREVIEW_CHANGED');
    const latestPreview = await preview();
    assert.deepEqual(latestPreview.order.clientOrganization, buyer);
    assert.deepEqual(latestPreview.invoice.buyer, revisedBuyer);
    assert.equal(latestPreview.revision, originalPreview.revision);
    const second = await issueInvoice(latestPreview);
    assert.deepEqual(second.order.clientOrganization, revisedBuyer);

    const { clientOrganization, ...legacyOrganizationOrder } = selected;
    assert.ok(clientOrganization);
    const replaceOrder = workspace.db.prepare('UPDATE orders SET document = ? WHERE enterprise = ? AND id = ?');
    replaceOrder.run(JSON.stringify(legacyOrganizationOrder), 'service', selected.id);
    const legacyWithCompany = await preview();
    assert.equal(legacyWithCompany.order.clientOrganization, undefined);
    assert.deepEqual(legacyWithCompany.invoice.buyer, revisedBuyer);

    await call('/organizations/' + company.id, 'PATCH', { kinds: ['supplier'] });
    const unavailable = await preview();
    assert.equal(unavailable.invoice.buyer, null);
    assert.match(unavailable.invoice.issue, /организацию заказчика/);
    assert.equal((await issueInvoice(unavailable, 409)).code, 'SERVICE_INVOICE_CUSTOMER_REQUIRED');
    replaceOrder.run(JSON.stringify(selected), 'service', selected.id);
    assert.deepEqual((await preview()).invoice.buyer, buyer);

    const versions = await call(documentPath, 'GET');
    assert.deepEqual(versions.find(({ id }) => id === first.id).order.clientOrganization, buyer);
    assert.deepEqual(versions.find(({ id }) => id === second.id).order.clientOrganization, revisedBuyer);
  });

  await t.test('organization payments record invoice only and preserve earlier methods and refunds', async () => {
    const company = await call('/organizations', 'POST', { name: 'Учебная организация', kinds: ['customer'] }, 201);
    const fields = { enterprise: 'service', plate: 'А153АА777', items: [{ name: 'Работа', price: 2500 }] };
    const created = await call('/orders', 'POST', fields, 201);
    const orderPath = '/orders/' + created.id;
    const patchOrder = (fields, status) => call(orderPath, 'PATCH', { enterprise: 'service', ...fields }, status);
    const pay = (fields, status = 201) => call(orderPath + '/payments', 'POST', { enterprise: 'service', ...fields }, status);
    const card = { amount: 300, method: 'card', requestId: 'previous-card' };
    assert.equal((await pay({ ...card, method: 'invoice' }, 400)).code, 'SERVICE_PAYMENT_INVOICE_REQUIRES_ORGANIZATION');
    const previous = recordPayment(created, card, created.updatedAt, { actor });
    const replaceOrder = workspace.db.prepare(`UPDATE orders SET document = ? WHERE enterprise = 'service' AND id = ?`);
    replaceOrder.run(JSON.stringify(previous), previous.id);
    await patchOrder({ status: 'in_progress', bayId: bay.id, employeeId: fallback.id });
    await patchOrder({ status: 'ready' });

    const delivery = { status: 'delivered', organizationId: company.id, payment: { amount: 700, method: 'invoice', requestId: 'delivery-invoice' } };
    assert.equal((await patchOrder({ ...delivery, payment: { ...delivery.payment, method: 'cash' } }, 400)).code, 'SERVICE_PAYMENT_INVOICE_REQUIRED');
    const delivered = await patchOrder(delivery);
    assert.equal(delivered.organizationId, company.id);
    assert.equal(delivered.paid, 1000);
    assert.deepEqual(await patchOrder(delivery), delivered);

    const legacy = { ...delivered };
    delete legacy.organizationId;
    replaceOrder.run(JSON.stringify(legacy), legacy.id);
    assert.equal((await pay({ ...card, requestId: 'another-card' }, 400)).code, 'SERVICE_PAYMENT_INVOICE_REQUIRED');
    assert.deepEqual(await pay(card), legacy);
    const later = await pay({ amount: 200, method: 'invoice', requestId: 'later-invoice' });
    assert.deepEqual(later.payments.map(({ method }) => method), ['card', 'invoice', 'invoice']);
    const refunded = await call(orderPath + '/refunds', 'POST', { enterprise: 'service', paymentId: previous.payments[0].id,
      requestId: 'refund-old-card', amount: 150, reason: 'Корректировка старой оплаты' }, 201);
    assert.equal(refunded.refunds[0].method, 'card');
    assert.equal(refunded.paid, 1050);
  });

  await t.test('document footer texts are independent and frozen with an alternate issuer', async () => {
    const saveTexts = (documentFooterTexts, status) => call('/enterprise-profile', 'PATCH', { documentFooterTexts }, status);
    const originalText = 'Условия гарантии\nПорядок обращения';
    const first = await saveTexts({ order: '  Условия гарантии\r\nПорядок обращения  ' });
    assert.deepEqual(first.documentFooterTexts, { order: originalText });
    assert.deepEqual((await saveTexts({ handover: 'Условия хранения' })).documentFooterTexts, {
      order: originalText, handover: 'Условия хранения',
    });
    await saveTexts({ invalid: 'Неизвестный документ' }, 400);
    await saveTexts({ order: 'x'.repeat(2501) }, 400);

    const issuer = await call('/enterprise-profile/companies', 'POST', {
      name: 'Дополнительная компания', inn: '7701234562', address: 'Улица Испытаний, дом 2',
    }, 201);
    const created = await call('/orders', 'POST', {
      enterprise: 'service', issuerCompanyId: issuer.id, plate: 'А154АА777',
      items: [{ name: 'Диагностика', price: 2500 }],
    }, 201);
    const endpoint = '/orders/' + created.id + '/documents';
    const { preview } = await call(endpoint + '?preview=1', 'GET');
    assert.equal(preview.profile.id, issuer.id);
    assert.equal(preview.profile.documentFooterTexts.order, originalText);
    const version = await call(endpoint, 'POST', {
      type: 'order', expectedUpdatedAt: preview.order.updatedAt, previewRevision: preview.revision,
    }, 201);

    assert.deepEqual((await saveTexts({ order: '  ' })).documentFooterTexts, { handover: 'Условия хранения' });
    const current = await call(endpoint + '?preview=1', 'GET');
    assert.deepEqual(current.preview.profile.documentFooterTexts, { handover: 'Условия хранения' });
    assert.equal(current.items[0].id, version.id);
    assert.equal(current.items[0].profile.documentFooterTexts.order, originalText);
  });

  await t.test('old recommendations fit in the single field and can be cleared', async () => {
    const urgentRecommendations = 'А'.repeat(4000);
    const recommendations = 'Б'.repeat(4000);
    const created = await call('/orders', 'POST', {
      enterprise: 'service', issuerCompanyId: 'primary', plate: 'А155АА777', urgentRecommendations, recommendations,
    }, 201);
    const combined = serviceOrderRecommendations(created);
    assert.equal(combined, `${urgentRecommendations}\n${recommendations}`);
    assert.equal(combined.length, serviceOrderRecommendationsLimit);

    const orderPath = '/orders/' + created.id;
    const saved = await call(orderPath, 'PATCH', {
      enterprise: 'service', expectedUpdatedAt: created.updatedAt, urgentRecommendations: '', recommendations: combined,
    });
    assert.equal(saved.urgentRecommendations, undefined);
    assert.equal(saved.recommendations, combined);
    const { preview } = await call(orderPath + '/documents?preview=1', 'GET');
    assert.equal(serviceOrderRecommendations(preview.order), combined);

    const cleared = await call(orderPath, 'PATCH', {
      enterprise: 'service', expectedUpdatedAt: saved.updatedAt, urgentRecommendations: '', recommendations: '',
    });
    assert.equal(serviceOrderRecommendations(cleared), '');
  });
});
