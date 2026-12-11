import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { markDailyWorkCompletion } from './service-motivation-accruals.mjs';

const daily = { basis: 'work_day', type: 'fixed', trigger: 'ready', amount: 1_250 };

test('direct delivery can count a new completion but never an existing or historic one', () => {
  const now = '2026-03-01T21:15:00.000Z';
  const previous = { status: 'in_progress', startedAt: '2026-03-01T20:15:00.000Z' };
  const order = { ...previous, enterprise: 'service', status: 'delivered', deliveredAt: now, employeeId: 'original',
    items: [{ employeeId: 'actual', price: 1_000 }, { employeeId: 'actual', price: 200 },
      { employeeId: 'declined', price: 3_000, approval: 'declined' }, { employeeId: 'part', price: 700, kind: 'part' },
      { employeeId: 'zero', price: 0 }] };
  assert.deepEqual(markDailyWorkCompletion({ ...order }, previous, now), { stamp: now, employeeIds: ['actual', 'zero'] });
  assert.deepEqual(markDailyWorkCompletion({ ...order, employeeId: null, items: [{ price: 0 }] }, previous, now),
    { stamp: now, employeeIds: [] });
  assert.equal(markDailyWorkCompletion({ ...order }, { ...previous, status: 'ready' }, now), null);
  assert.equal(markDailyWorkCompletion({ ...order }, { ...previous, dailyWorkCompletionRecorded: true }, now), null);
  assert.equal(markDailyWorkCompletion({ ...order, deliveredAt: previous.startedAt }, previous, now), null);
  assert.equal(markDailyWorkCompletion({ ...order, washRetailSale: true }, previous, now), null);
});

for (const branchEnterprise of ['service', 'detailing', 'wash']) {
  test(`${branchEnterprise} pays the daily rate once per working employee and Moscow date`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-01T20:45:00Z') });
    const workspace = createWorkspace(':memory:', { branchEnterprise });
    const server = createServer((request, response) => void workspace.handle(
      request, response, new URL(request.url, 'http://localhost'), {
        requireServiceSession: () => ({ account: { id: 'manager', name: 'Управляющий' } }),
      },
    ));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      await new Promise((resolve) => server.close(resolve));
      workspace.close();
    });

    const wash = branchEnterprise === 'wash';
    const detailing = branchEnterprise === 'detailing';
    const enterprise = wash ? 'wash' : 'service';
    async function request(path, method = 'GET', body, status = 200) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify({ ...body, enterprise }),
      });
      const result = await response.json();
      assert.equal(response.status, status, JSON.stringify(result));
      return result;
    }

    let bayId;
    let vehicleCategoryId;
    let serviceId;
    let secondServiceId;
    let freeServiceId;
    if (wash) {
      const [bay] = workspace.saveWashBoxes({ boxes: [{ name: 'Бокс' }] }, 'fixture');
      bayId = bay.id;
      const { vehicleCategories: [category] } = await request('/catalog/wash-setup', 'PATCH', {
        action: 'class-add', version: 0, name: 'Легковой',
      });
      vehicleCategoryId = category.id;
      const makeService = (name, price) => request('/catalog/services', 'POST', { name, price, duration: 30, vehicleCategoryId }, 201);
      serviceId = (await makeService('Мойка', 650)).id;
      secondServiceId = (await makeService('Салон', 540)).id;
      freeServiceId = (await makeService('Бесплатная услуга', 0)).id;
    } else {
      const { revision, posts } = workspace.servicePosts();
      bayId = workspace.saveServicePosts({ revision, posts: [...posts, { name: 'Пост' }] }, 'fixture').posts.at(-1).id;
      await request('/enterprise-profile', 'PATCH', { name: 'Станция тестирования', inn: '7701234560', address: 'Тестовый адрес' });
    }
    const addEmployee = (name) => request('/catalog/employees', 'POST', { name }, 201);
    const [master, colleague, omitted] = await Promise.all(['Мастер', 'Коллега', 'Без работ'].map(addEmployee));
    const groupFields = { kind: 'motivation', name: 'Дневная ставка', rules: [daily] };
    const scheme = await request('/staff-groups', 'POST', groupFields, 201);
    await request('/staff-groups', 'POST', { ...groupFields, name: 'Ошибочная схема', rules: [daily, { ...daily, amount: 1 }] }, 400);
    const row = { name: 'Работа', duration: 30, quantity: 1, price: 1_000 };
    let nextPlate = 100;
    const createOrder = (workers, fields = {}, free = false) => {
      const items = wash ? workers.map(({ id }, index) => ({ employeeId: id, serviceId: free ? freeServiceId : index ? secondServiceId : serviceId }))
        : workers.map(({ id }, index) => ({ ...row, name: `Работа ${index + 1}`, ...(free && { price: 0 }),
          ...(!detailing && { employeeId: id }) }));
      return request('/orders', 'POST', { status: 'queued', plate: `А${nextPlate++}ВС777`, vehicle: 'Тестовый автомобиль',
        clientName: 'Клиент', phone: '+79990000001', bayId, items, ...(wash && { vehicleCategoryId }),
        ...(detailing && { inspection: 'Видимых дефектов нет', detailPayBasis: 'team_services',
          detailPerformers: workers.map(({ id }) => ({ employeeId: id, percent: 0 })) }),
        ...fields,
      }, 201);
    };
    const patchOrder = (order, fields) => request('/orders/' + order.id, 'PATCH', { expectedUpdatedAt: order.updatedAt, ...fields });
    const finish = async (workers, { free = false } = {}) => {
      const created = await createOrder(workers, {}, free);
      const started = await patchOrder(created, { status: 'in_progress' });
      return patchOrder(started, { status: 'ready' });
    };
    const setScheme = (employee) => request('/catalog/employees/' + employee.id, 'PATCH', { motivationId: scheme.id });
    const readState = () => request('/state?enterprise=' + enterprise);
    const accruals = async () => (await readState()).employeeMotivationAccruals.filter(({ basis }) => basis === 'work_day');
    const withoutScheme = await finish([master]);
    assert.deepEqual(await accruals(), []);
    for (const employee of [master, colleague, omitted]) await setScheme(employee);
    const ordinaryEdit = await patchOrder(withoutScheme, { notes: 'Обычная правка' });
    assert.deepEqual(await accruals(), []);
    await createOrder([omitted], { status: 'scheduled', scheduledAt: '2026-03-02T13:00:00+03:00' });
    assert.deepEqual(await accruals(), []);
    const first = await finish([master, colleague]);
    const firstEntries = await accruals();
    assert.equal(firstEntries.length, 2);
    assert.deepEqual(firstEntries.map(({ employeeId }) => employeeId).sort(), [master.id, colleague.id].sort());
    assert.ok(firstEntries.every((entry) => entry.day === '2026-03-01' && entry.amount === 1_250 &&
      entry.orderId === first.id && entry.ruleId === scheme.rules[0].id));
    await request('/staff-groups/' + scheme.id, 'PATCH', { rules: [{ ...scheme.rules[0], amount: 1_700 }] });
    await finish([master]);
    assert.deepEqual(await accruals(), firstEntries);

    t.mock.timers.setTime(Date.parse('2026-03-01T21:15:00Z'));
    const reopened = await patchOrder(ordinaryEdit, { status: 'in_progress' });
    await patchOrder(reopened, { status: 'ready' });
    assert.deepEqual(await accruals(), firstEntries);
    const second = await finish([master]);
    const records = await accruals();
    assert.equal(records.length, 3);
    assert.equal(records.find(({ orderId }) => orderId === second.id).day, '2026-03-02');
    assert.equal(records.find(({ orderId }) => orderId === second.id).amount, 1_700);
    if (wash) {
      const paid = await request('/orders/' + second.id + '/payments', 'POST', {
        method: 'cash', amount: second.total, requestId: 'daily-wash-cash', expectedUpdatedAt: second.updatedAt,
      }, 201);
      assert.equal(paid.status, 'delivered');
    } else if (detailing) {
      const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=';
      await request('/orders/' + second.id + '/photos', 'POST', { name: 'Приёмка.png', stage: 'intake', base64 }, 201);
      await patchOrder(await request('/orders/' + second.id + '/current'), { status: 'delivered' });
    } else {
      await patchOrder(second, { status: 'delivered' });
    }
    assert.deepEqual(await accruals(), records);
    t.mock.timers.setTime(Date.parse('2026-03-02T21:15:00Z'));
    const freeOrder = await finish([colleague], { free: true });
    assert.equal(freeOrder.total, 0);
    assert.deepEqual((await accruals()).filter(({ orderId }) => orderId === freeOrder.id)
      .map(({ day, employeeId, amount }) => [day, employeeId, amount]), [['2026-03-03', colleague.id, 1_700]]);
    assert.deepEqual((await readState()).employeePayouts, []);
  });
}
