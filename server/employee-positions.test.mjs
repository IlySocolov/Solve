import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

for (const branchEnterprise of ['service', 'detailing', 'wash']) {
  test(`${branchEnterprise} employee cards accept approved positions and retain existing values`, async (t) => {
    const workspace = createWorkspace(':memory:', { branchEnterprise });
    const enterprise = branchEnterprise === 'wash' ? 'wash' : 'service';
    const server = createServer((request, response) => void workspace.handle(
      request, response, new URL(request.url, 'http://localhost'), {
        tenant: true,
        requireServiceSession: () => ({ account: { id: 'manager', name: 'Управляющий' } }),
      },
    ));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      await new Promise((resolve) => server.close(resolve));
      workspace.close();
    });

    async function request(path, method, status, body) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
        method,
        ...(body && { body: JSON.stringify({ ...body, enterprise }) }),
        headers: { 'Content-Type': 'application/json' },
      });
      const payload = await response.json();
      assert.equal(response.status, status, JSON.stringify(payload));
      return payload;
    }

    const basePath = '/catalog/employees';
    const master = await request(basePath, 'POST', 201, { name: 'Олег', position: 'Мастер' });
    assert.equal(master.position, 'Мастер');
    const receptionist = await request(basePath, 'POST', 201, { name: 'Елена', position: 'Мастер-приёмщик' });
    assert.equal(receptionist.position, 'Мастер-приёмщик');
    const manager = await request(basePath, 'POST', 201, { name: 'Михаил', position: 'Управляющий' });
    assert.equal(manager.position, 'Управляющий');
    const administrator = await request(basePath, 'POST', 201, { name: 'Анна', position: 'Администратор' });
    assert.equal(administrator.position, 'Администратор');
    const invalid = await request(basePath, 'POST', 400, { name: 'Иван', position: 'Контролёр' });
    assert.equal(invalid.code, 'INVALID_EMPLOYEE_POSITION');
    const washExecutor = await request(basePath, 'POST', enterprise === 'wash' ? 201 : 400, { name: 'Иван', position: 'Мойщик' });
    if (enterprise === 'wash') assert.equal(washExecutor.position, 'Мойщик');
    else assert.equal(washExecutor.code, 'INVALID_EMPLOYEE_POSITION');

    const legacy = enterprise === 'wash' ? 'Автомойщик' : 'Механик';
    const storedPosition = legacy + ' ';
    workspace.db.prepare(`
      UPDATE catalog SET document = json_set(document, '$.position', ?)
      WHERE enterprise = ? AND type = 'employees' AND id = ?
    `).run(storedPosition, enterprise, master.id);
    const masterPath = `${basePath}/${master.id}`;
    const unchanged = await request(masterPath, 'PATCH', 200, { name: 'Олег М.' });
    assert.equal(unchanged.position, storedPosition);
    const resubmitted = await request(masterPath, 'PATCH', 200, { name: 'Олег М.', position: legacy });
    assert.equal(resubmitted.position, storedPosition);
    const updated = await request(masterPath, 'PATCH', 200, { position: 'Мастер-приёмщик' });
    assert.equal(updated.position, 'Мастер-приёмщик');
    await request(masterPath, 'PATCH', 400, { position: legacy });
    const cleared = await request(masterPath, 'PATCH', 200, { position: '' });
    assert.equal(cleared.position, '');

    const scheme = await request('/staff-groups', 'POST', 201, {
      kind: 'motivation', name: 'Премия за выручку',
      rules: [{ basis: 'bonus', type: 'fixed', trigger: 'confirmed', amount: 1_000 }],
    });
    await request(basePath + '/' + manager.id, 'PATCH', 200, { motivationId: scheme.id });
    const accrual = {
      requestId: randomUUID(), employeeId: manager.id, ruleId: scheme.rules[0].id, quantity: 1, rate: 1_000,
    };
    const accrued = await request('/employee-payouts/accruals', 'POST', 201, accrual);
    assert.equal(accrued.amount, 1_000);
    assert.deepEqual(await request('/employee-payouts/accruals', 'POST', 201, accrual), accrued);
    const snapshot = await request('/state?enterprise=' + enterprise, 'GET', 200);
    assert.deepEqual(snapshot.employeeMotivationAccruals.filter(({ id }) => id === accrued.id), [accrued]);
    assert.equal(snapshot.employeePayouts.some(({ id }) => id === accrued.id), false);

    if (enterprise === 'service') {
      workspace.db.prepare(`
        INSERT INTO service_business_settings (type, document) VALUES ('profile', ?)
        ON CONFLICT(type) DO UPDATE SET document = excluded.document
      `).run(JSON.stringify({ employeeRoles: ['Управляющий', 'Администратор'] }));
      const { enterpriseProfile } = await request('/state?enterprise=service', 'GET', 200);
      assert.deepEqual(enterpriseProfile.employeeRoles, ['Управляющий', 'Администратор', 'Мастер-приёмщик', 'Мастер']);
    }
  });
}
