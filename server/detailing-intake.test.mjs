import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

test('detailing intake moves verified draft photos, reserves materials and accrues profit shares once', async (t) => {
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'detailing' });
  const server = createServer((request, response) => workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
    requireServiceSession: () => ({ account: { id: 'manager', name: 'Приёмщик' } }),
    masterOnly: Boolean(request.headers['x-test-master']),
    photoEmployeeId: () => request.headers['x-test-master'],
    canViewFinancials: !request.headers['x-test-receptionist'],
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
  });

  async function call(path, method = 'GET', body, status = 200, headers = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...headers },
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }

  const enterprise = 'service';
  const lead = await call('/catalog/employees', 'POST', { enterprise, name: 'Александр' }, 201);
  const partner = await call('/catalog/employees', 'POST', { enterprise, name: 'Анна' }, 201);
  const service = await call('/catalog/services', 'POST', { enterprise, name: 'Полировка', price: 1000, costPrice: 80 }, 201);
  const { products: [product], defaultWarehouseId } = await call('/inventory/products', 'POST', {
    name: 'Полировальная паста', kind: 'consumable', unit: 'л', costPrice: 400, price: 0,
  }, 201);
  await call('/inventory/movements', 'POST', {
    type: 'receipt', productId: product.id, warehouseId: defaultWarehouseId, quantity: 1,
  }, 201);
  await call('/enterprise-profile', 'PATCH', { name: 'Студия Solve', inn: '7701234560', address: 'Улица Испытаний, дом 1' });
  const defect = { id: 'first-mark', zone: 'right', x: 54.2, y: 30, type: 'chip', note: 'Скол передней двери', photoIds: [] };
  const form = {
    enterprise, plate: 'А150АА777', vehicle: 'BMW X5', clientName: 'Никита', phone: '+79990000001', contractorCost: 20,
    items: [{ id: 'polish', serviceId: service.id, name: service.name, price: service.price, employeeId: lead.id },
      { id: 'prep', name: 'Подготовка', price: 400, costPrice: 40, employeeId: partner.id },
      { id: 'paste', kind: 'consumable', name: product.name, price: 220, quantity: 0.25,
        stockProductId: product.id, stockWarehouseId: defaultWarehouseId }],
    detailPerformers: [{ employeeId: lead.id, percent: 60 }, { employeeId: partner.id, percent: 70 }],
    detailDefects: [defect],
  };
  const draft = await call('/order-drafts', 'POST', { id: randomUUID(), savedAt: new Date().toISOString(), form });
  assert.deepEqual(draft.form.detailPerformers, form.detailPerformers);
  assert.deepEqual(draft.form.detailDefects, form.detailDefects);
  const draftPhotos = `/order-drafts/${draft.id}/photos`;
  const picture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=';
  const photo = await call(draftPhotos, 'POST', {
    name: 'Скол.png', stage: 'intake', base64: picture,
  }, 201);
  const submit = { ...form, sourceDraftId: draft.id, detailDefects: [{ ...defect, photoIds: [photo.id] }] };
  await call('/orders', 'POST', { ...submit, detailDefects: [{ ...defect, photoIds: ['wrong-photo'] }] }, 400);
  await call('/orders', 'POST', { ...submit, detailPerformers: [{ employeeId: lead.id, percent: 100.01 }] }, 400);
  const incompleteIntake = await call('/orders', 'POST', { ...submit, completeDetailingIntake: true }, 409);
  assert.equal(incompleteIntake.code, 'DETAILING_INTAKE_INCOMPLETE');
  assert.deepEqual(await call(draftPhotos), [photo]);
  const order = await call('/orders', 'POST', submit, 201);
  const path = `/orders/${order.id}`;
  assert.equal(order.employeeId, lead.id);
  assert.equal(order.items[0].serviceId, service.id);
  assert.equal(order.items[0].costPrice, service.costPrice);
  assert.equal(order.items[2].stockReservedQuantity, 0.25);
  assert.deepEqual((await call(path + '/current')).detailDefects, submit.detailDefects);
  assert.deepEqual((await call(path + '/documents', 'POST', { type: 'handover' }, 201)).order.detailDefects, submit.detailDefects);
  const masterHeaders = { 'X-Test-Master': partner.id };
  const photos = await call(path + '/photos', 'GET', undefined, 200, masterHeaders);
  assert.deepEqual(photos, [photo]);
  const master = await call('/photo-orders', 'GET', undefined, 200, masterHeaders);
  assert.deepEqual(master.orders[0].tasks.map(({ name }) => name), ['Подготовка']);
  const state = await call('/state?enterprise=detailing');
  assert.equal(state.clients[0].name, 'Никита');
  const denied = await call(path, 'PATCH', {
    enterprise, detailPerformers: [{ employeeId: lead.id, percent: 100 }],
  }, 403, { 'X-Test-Receptionist': '1' });
  assert.equal(denied.code, 'DETAILING_SHARE_FORBIDDEN');
  const patch = (change) => call(path, 'PATCH', { enterprise, ...change });
  await patch({ status: 'in_progress' });
  await call(path + '/stock-issue', 'PATCH', { itemId: 'paste' });
  const ready = await patch({ status: 'ready' });
  assert.deepEqual(ready.motivationAccruals.map(({ employeeId, amount }) => [employeeId, amount])
    .sort((a, b) => a[1] - b[1]), [[partner.id, 252], [lead.id, 552]]);
  assert.deepEqual((await patch({ notes: 'Проверили результат' })).motivationAccruals, ready.motivationAccruals);
  const reopened = await patch({ status: 'in_progress' });
  assert.deepEqual(reopened.motivationAccruals.slice(-2).map(({ amount }) => amount).sort((a, b) => a - b), [-552, -252]);
  await patch({ status: 'ready' });
  const incompleteDelivery = await call(path, 'PATCH', { enterprise, status: 'delivered' }, 409);
  assert.equal(incompleteDelivery.code, 'DETAILING_INTAKE_INCOMPLETE');
  assert.equal((await call(path + '/current')).status, 'ready');
  await call(path + '/photos', 'POST', { name: 'Вид спереди.png', stage: 'intake', base64: picture }, 201);
  assert.equal((await patch({ status: 'delivered' })).status, 'delivered');

  const scheme = await call('/staff-groups', 'POST', { enterprise, kind: 'motivation', name: 'Процент от работ',
    rules: [{ type: 'percent', amount: 20, basis: 'work', trigger: 'ready' },
      { type: 'fixed', amount: 42_000, basis: 'month', trigger: 'month_end' }] }, 201);
  await call(`/catalog/employees/${partner.id}`, 'PATCH', { enterprise, motivationId: scheme.id });
  const inherited = { employeeId: partner.id, percent: 0, payMode: 'motivation' };
  const next = { enterprise, plate: 'А151АА777', items: [{ id: 'polish', serviceId: service.id, name: service.name, price: service.price, employeeId: partner.id }],
    detailPerformers: [{ employeeId: lead.id, percent: 0 }, inherited] };
  const nextDraft = await call('/order-drafts', 'POST', { id: randomUUID(), savedAt: new Date().toISOString(), form: next });
  assert.deepEqual(nextDraft.form.detailPerformers, next.detailPerformers);
  await call('/orders', 'POST', { ...next, detailPerformers: [{ ...inherited, percent: 80 }] }, 400);
  const [percentRule, fixedRule] = scheme.rules;
  const office = { 'X-Test-Receptionist': '1' };
  const withOverrides = (rateOverrides) => [next.detailPerformers[0], { ...inherited, rateOverrides }];
  const overrideTeam = withOverrides({ [percentRule.id]: 25 });
  const fixedDenied = await call('/orders', 'POST', { ...next, detailPerformers: withOverrides({ [fixedRule.id]: 25 }) }, 400);
  assert.equal(fixedDenied.code, 'DETAILING_MOTIVATION_RATE_UNKNOWN');
  await call('/orders', 'POST', { ...next, detailPerformers: withOverrides({ [percentRule.id]: 100.01 }) }, 400);
  await call('/orders', 'POST', { ...next, detailPerformers: withOverrides({ [percentRule.id]: 25.001 }) }, 400);
  await call('/orders', 'POST', { ...next, detailPerformers: overrideTeam }, 403, office);
  const overrideDraft = await call('/order-drafts', 'POST', {
    id: randomUUID(), savedAt: new Date().toISOString(), form: { ...next, detailPerformers: overrideTeam },
  });
  assert.deepEqual(overrideDraft.form.detailPerformers, overrideTeam);
  const accepted = await call('/orders', 'POST', { ...next, sourceDraftId: nextDraft.id }, 201, office);
  const acceptPath = `/orders/${accepted.id}`;
  const saved = await call(acceptPath + '/current');
  assert.deepEqual(saved.detailPerformers, next.detailPerformers);
  assert.equal(saved.items[0].costPrice, 80);
  await call(acceptPath, 'PATCH', { enterprise, status: 'in_progress' });
  const finished = await call(acceptPath, 'PATCH', { enterprise, status: 'ready' });
  assert.deepEqual(finished.motivationAccruals.map(({ basis, employeeId, amount }) => [basis, employeeId, amount]),
    [['work', partner.id, 184]]);
  const adjusted = await call(acceptPath, 'PATCH', { enterprise, detailPerformers: overrideTeam });
  assert.deepEqual(adjusted.detailPerformers, overrideTeam);
  assert.deepEqual(adjusted.motivationAccruals.map(({ amount, ruleId, trigger }) => [amount, ruleId, trigger]),
    [[184, percentRule.id, 'ready'], [46, percentRule.id, 'ready']]);
  const retained = await call(acceptPath, 'PATCH', { enterprise, detailPerformers: next.detailPerformers }, 200, office);
  assert.deepEqual(retained.detailPerformers, overrideTeam);
  await call(acceptPath, 'PATCH', { enterprise, detailPerformers: withOverrides({}) }, 403, office);
  await call(acceptPath, 'PATCH', { enterprise, detailPerformers: withOverrides({ [percentRule.id]: 26 }) }, 403, office);
  await call(acceptPath, 'PATCH', { enterprise, detailPerformers: [next.detailPerformers[0]] }, 403, office);
  const zero = await call(acceptPath, 'PATCH', { enterprise, detailPerformers: withOverrides({ [percentRule.id]: 0 }) });
  assert.equal(zero.motivationAccruals.at(-1).amount, -230);
  const restored = await call(acceptPath, 'PATCH', { enterprise, detailPerformers: withOverrides({}) });
  assert.deepEqual(restored.detailPerformers, next.detailPerformers);
  assert.equal(restored.motivationAccruals.at(-1).amount, 184);
  const noted = await call(acceptPath, 'PATCH', { enterprise, notes: 'Готовность подтверждена' });
  assert.deepEqual(noted.motivationAccruals, restored.motivationAccruals);
  const legacy = await call(acceptPath, 'PATCH', { enterprise, detailPayBasis: 'team_services' });
  assert.equal(legacy.detailPayBasis, undefined);
  assert.equal(legacy.items[0].employeeId, partner.id);
  assert.deepEqual(legacy.motivationAccruals, restored.motivationAccruals);

  const teamPlan = await call('/staff-groups', 'POST', { enterprise, kind: 'motivation', name: 'Процент команды',
    rules: [{ type: 'percent', amount: 20, basis: 'work', trigger: 'ready' },
      { type: 'percent', amount: 10, basis: 'order', trigger: 'paid' },
      { type: 'fixed', amount: 42_000, basis: 'month', trigger: 'month_end' }] }, 201);
  await call(`/catalog/employees/${partner.id}`, 'PATCH', { enterprise, motivationId: teamPlan.id });
  const team = {
    enterprise, plate: 'А152АА777', detailPayBasis: 'team_services', discountMode: 'rubles', discountValue: 200,
    items: [{ id: 'polish', serviceId: service.id, name: service.name, price: service.price, employeeId: partner.id, pieceworkAccrued: 100 },
      { id: 'prep', name: 'Подготовка', price: 300, quantity: 2, costPrice: 20 },
      { id: 'material', kind: 'consumable', name: 'Материал', price: 400, costPrice: 350 }],
    detailPerformers: [{ employeeId: lead.id, percent: 50 }, inherited],
  };
  const tooMuch = await call('/orders', 'POST', { ...team,
    detailPerformers: [{ employeeId: lead.id, percent: 71 }, inherited] }, 400);
  assert.equal(tooMuch.code, 'DETAILING_TEAM_SHARE_EXCEEDED');
  const shared = await call('/orders', 'POST', team, 201);
  assert.equal(shared.detailPayBasis, 'team_services');
  assert.equal(shared.total, 1800);
  assert.ok(shared.items.every(({ employeeId }) => !employeeId));
  assert.equal(shared.items[0].pieceworkAccrued, null);
  const teamPath = `/orders/${shared.id}`;
  await call(teamPath, 'PATCH', { enterprise, status: 'in_progress' });
  const teamReady = await call(teamPath, 'PATCH', { enterprise, status: 'ready' });
  assert.deepEqual(teamReady.motivationAccruals.map(({ amount }) => amount).sort((a, b) => a - b), [264, 660]);
  const [readyRule, paidRule] = teamPlan.rules;
  await call(`/staff-groups/${teamPlan.id}`, 'PATCH', { enterprise,
    rules: teamPlan.rules.map((rule) => rule.id === readyRule.id ? { ...rule, trigger: 'paid' } : rule) });
  const corrected = await call(teamPath, 'PATCH', { enterprise,
    detailPerformers: [team.detailPerformers[0], { ...inherited, rateOverrides: { [readyRule.id]: 30 } }] });
  assert.deepEqual(corrected.motivationAccruals.map(({ amount }) => amount).sort((a, b) => a - b), [132, 264, 660]);
  const paid = await call(teamPath + '/payments', 'POST', { enterprise, amount: 1800, method: 'cash', requestId: randomUUID() }, 201);
  assert.deepEqual(paid.motivationAccruals.filter(({ ruleId }) => ruleId === paidRule.id).map(({ amount }) => amount), [132]);
  assert.deepEqual(paid.motivationAccruals.filter(({ ruleId }) => ruleId === readyRule.id).map(({ trigger, amount }) => [trigger, amount]),
    [['ready', 264], ['ready', 132]]);
  const unsettled = await call('/orders', 'POST', { enterprise, plate: 'А153АА777', employeeId: partner.id,
    items: [{ id: 'existing-service', name: 'Ручная работа', price: 1800, employeeId: partner.id, pieceworkAccrued: 100 }] }, 201);
  const migrated = await call(`/orders/${unsettled.id}`, 'PATCH', { enterprise, detailPayBasis: 'team_services' });
  assert.equal(migrated.detailPayBasis, 'team_services');
  assert.equal(migrated.items[0].employeeId, null);
  assert.equal(migrated.items[0].pieceworkAccrued, null);
  assert.deepEqual(migrated.detailPerformers, [inherited]);

  // Bank confirmations use the same accrual write as already accepted cash. A later payroll change
  // may reduce the remaining share in the pool, but must never roll back the payment record.
  const collecting = await call('/orders', 'POST', {
    enterprise, plate: 'А154АА777', detailPayBasis: 'team_services',
    items: [{ id: 'ready-service', name: 'Основная работа', price: 1800 }],
    detailPerformers: [{ employeeId: lead.id, percent: 40 }, inherited],
  }, 201);
  const collectingPath = '/orders/' + collecting.id;
  await call(collectingPath, 'PATCH', { enterprise, status: 'in_progress' });
  await call(collectingPath, 'PATCH', { enterprise, status: 'ready' });
  await call(`/staff-groups/${teamPlan.id}`, 'PATCH', { enterprise,
    rules: teamPlan.rules.map((rule) => rule.id === paidRule.id ? { ...rule, amount: 100 } : rule) });
  const settlement = await call(collectingPath + '/payments', 'POST',
    { enterprise, amount: 1800, method: 'cash', requestId: randomUUID() }, 201);
  assert.equal(settlement.paid, 1800);
  assert.equal(settlement.motivationAccruals.reduce((sum, { amount }) => sum + amount, 0), 1800);

  await t.test('a contact-only detailing order can reopen and requires complete intake before work', async () => {
    const contact = { clientName: 'Клиент без машины', phone: '+79990001122' };
    const partial = { enterprise, status: 'queued', partialDetailingIntake: true, ...contact };
    for (const [field, invalid] of [['clientName', '   '], ['phone', '+7 999']]) {
      const error = await call('/orders', 'POST', { ...partial, [field]: invalid }, 400);
      assert.equal(error.code, 'DETAILING_INTAKE_INCOMPLETE');
      assert.equal(error.action.field, field);
    }
    for (const change of [{ status: 'in_progress' }, { completeDetailingIntake: true }, { partialDetailingIntake: 'true' }]) {
      const error = await call('/orders', 'POST', { ...partial, ...change }, 400);
      assert.equal(error.code, 'DETAILING_PARTIAL_INTAKE_INVALID');
    }

    const pending = await call('/orders', 'POST', partial, 201);
    const path = '/orders/' + pending.id;
    assert.ok(pending.number > 0);
    assert.equal(pending.status, 'queued');
    assert.equal(pending.plate, '');
    assert.equal(pending.vehicle, '');
    assert.equal(pending.detailIntakePending, true);
    assert.equal(pending.detailIntakeCompletedAt, undefined);
    const orderOnAnotherSession = (await call('/state?enterprise=detailing')).orders.find(({ id }) => id === pending.id);
    assert.equal(orderOnAnotherSession.detailIntakePending, true);
    assert.equal(orderOnAnotherSession.clientName, contact.clientName);

    const edit = (body, status) => call(path, 'PATCH', { enterprise, ...body }, status);
    const rejectStart = async (field) => {
      const failure = await edit({ status: 'in_progress' }, 409);
      assert.equal(failure.code, 'DETAILING_INTAKE_INCOMPLETE');
      assert.equal(failure.action.field, field);
      const current = await call(path + '/current');
      assert.equal(current.status, 'queued');
      assert.equal(current.detailIntakePending, true);
    };
    await rejectStart('plate');
    await edit({ ...partial, expectedUpdatedAt: pending.updatedAt, plate: 'А155АА777' });
    await rejectStart('vehicle');
    await edit({ ...partial, vehicle: 'BMW X5' });
    await rejectStart('detailDefects');
    await edit({ ...partial, detailDefects: [defect] });
    await rejectStart('intakePhotos');
    await call(path + '/photos', 'POST', { name: 'Общий вид.png', stage: 'intake', base64: picture }, 201);
    await rejectStart('items');
    const started = await edit({ status: 'in_progress', items: [{ id: 'wash-body', kind: 'service', name: 'Полировка', price: 600 }] });
    assert.equal(started.status, 'in_progress');
    assert.ok(started.detailIntakeCompletedAt);
    assert.equal(started.detailIntakePending, undefined);
    assert.equal(started.ownerId, pending.ownerId);

    const scheduled = await call('/orders', 'POST', { enterprise, ...contact, vehicle: 'BMW X3', status: 'scheduled',
      scheduledAt: '2099-12-01T10:00:00+03:00' }, 201);
    const scheduledPath = '/orders/' + scheduled.id;
    const acceptedPartial = await call(scheduledPath, 'PATCH', { ...partial, expectedUpdatedAt: scheduled.updatedAt });
    assert.equal(acceptedPartial.number, scheduled.number);
    assert.equal(acceptedPartial.status, 'queued');
    assert.equal(acceptedPartial.detailIntakePending, true);
    await call(scheduledPath + '/photos', 'POST', { name: 'Общий вид.png', stage: 'intake', base64: picture }, 201);
    const completed = await call(scheduledPath, 'PATCH', { enterprise, plate: 'А156АА777', inspection: 'Видимых дефектов нет.',
      items: [{ id: 'polish', kind: 'service', name: 'Полировка', price: 600 }], completeDetailingIntake: true });
    assert.equal(completed.status, 'queued');
    assert.ok(completed.detailIntakeCompletedAt);
    assert.equal(completed.detailIntakePending, undefined);
    const error = await call(scheduledPath, 'PATCH', partial, 400);
    assert.equal(error.code, 'DETAILING_PARTIAL_INTAKE_INVALID');
  });
});
